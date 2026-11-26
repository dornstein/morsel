// The request manager decides whether a request from a Morsel may go ahead. It doesn't know
// what kind of request it is: a classifier for each kind (web.mjs for web requests) describes
// the request and gives it a verdict, and the manager applies the verdict:
// - block: never allowed, whatever the user has remembered.
// - allow: always allowed.
// - ask: the user is asked every time.
// - ask-sticky: the user is asked unless a remembered approval covers the request, and can
//   allow it from now on for one of the request's scopes, for one Morsel or any Morsel, in
//   this chat or all chats.
// It also keeps this chat's activity log: the Morsels shown, and every request with who it
// says it's from, what decided it and how it went.
import { randomUUID } from 'node:crypto';

const LOG_LIMIT = 200;

export class AnswerError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

export class RequestManager {
	#pending = new Map();
	#nextEntryId = 1;
	log = [];

	// chat: this chat's ID. grants: a GrantStore. onAsk(): shows the panel where the user answers.
	constructor({ chat, grants, approvalTimeoutMs, onAsk }) {
		this.chat = chat;
		this.grants = grants;
		this.approvalTimeoutMs = approvalTimeoutMs;
		this.onAsk = onAsk;
	}

	record(entry) {
		const item = { id: this.#nextEntryId++, time: new Date().toISOString(), ...entry };
		this.log.push(item);
		if (this.log.length > LOG_LIMIT) {
			this.log.shift();
		}
		return item;
	}

	// Checks a request and runs it if it's allowed.
	// - request: { kind, action, target, from: { chat, morsel, morselTitle } }.
	// - classify(): resolves with the classifier's result: { verdict, reason, display, scopes,
	//   checked }, where checked is the form of the request the classifier checked.
	// - execute(checked, signal): carries out the request and resolves with { result, summary }.
	// Resolves with the result, or rejects with a message for the Morsel. The log entry's
	// decision says what allowed or refused the request where its status doesn't already, and
	// its ms is how long the request took once allowed, not counting the wait for an answer.
	async run(request, { classify, execute }, signal) {
		const entry = this.record({ kind: request.kind, what: `${request.action} ${request.target}`, from: request.from, status: 'checking' });
		let classification;
		try {
			classification = await classify();
		} catch (error) {
			Object.assign(entry, { status: 'failed', detail: error.message });
			throw error;
		}
		entry.what = classification.display?.title ?? entry.what;
		const decision = await this.#decide(request, classification, entry, signal);
		if (decision.how) {
			entry.decision = decision.how;
		}
		if (!decision.allowed) {
			entry.status = decision.status;
			throw new Error(decision.message);
		}
		entry.status = 'in progress';
		const started = Date.now();
		try {
			const { result, summary } = await execute(classification.checked, signal);
			Object.assign(entry, { status: 'ok', ms: Date.now() - started, summary });
			return result;
		} catch (error) {
			entry.ms = Date.now() - started;
			if (signal.aborted) {
				entry.status = 'cancelled';
				throw new Error('The Morsel cancelled the request.');
			}
			Object.assign(entry, { status: error.status ?? 'failed', detail: error.detail ?? error.message });
			throw error;
		}
	}

	async #decide(request, classification, entry, signal) {
		const { verdict, reason } = classification;
		if (verdict === 'allow') {
			return { allowed: true, how: `Allowed by rule: ${reason}` };
		}
		if (verdict === 'ask-sticky') {
			// If the approvals file can't be read, no remembered approval applies and the user is asked.
			const grants = await this.grants.list().catch(() => []);
			const grant = grants.find(each => this.#covers(each, request, classification));
			if (grant) {
				return { allowed: true, how: `Remembered approval: ${this.describe(grant)}` };
			}
		}
		if (verdict === 'ask' || verdict === 'ask-sticky') {
			entry.status = 'waiting for approval';
			return this.#ask(request, classification, signal);
		}
		const why = verdict === 'block' ? reason : `unknown verdict "${verdict}"`;
		return { allowed: false, status: 'blocked', how: why, message: `The request to ${request.target} was blocked: ${why}.` };
	}

	#covers(grant, request, classification) {
		return grant.kind === request.kind
			&& classification.scopes.some(scope => scope.key === grant.key)
			&& (grant.chat === '*' || grant.chat === request.from.chat)
			&& (grant.morsel === '*' || (request.from.morsel !== undefined && grant.morsel === request.from.morsel));
	}

	// Identical requests waiting at the same time share one prompt.
	async #ask(request, classification, signal) {
		const cancelled = { allowed: false, status: 'cancelled', message: 'The Morsel cancelled the request.' };
		if (signal.aborted) {
			return cancelled;
		}
		const key = JSON.stringify([request.kind, request.action, request.target, request.from.morsel ?? null, classification.display]);
		const prompt = [...this.#pending.values()].find(each => each.key === key) ?? this.#openPrompt(request, classification, key);
		prompt.waiters++;
		let onAbort;
		const aborted = new Promise(resolve => {
			onAbort = () => resolve(cancelled);
			signal.addEventListener('abort', onAbort, { once: true });
		});
		try {
			return await Promise.race([prompt.decision, aborted]);
		} finally {
			signal.removeEventListener('abort', onAbort);
			if (--prompt.waiters === 0) {
				this.#close(prompt, cancelled);
			}
		}
	}

	#openPrompt(request, classification, key) {
		const prompt = { id: randomUUID(), key, request, classification, time: new Date().toISOString(), waiters: 0 };
		prompt.decision = new Promise(resolve => prompt.settle = resolve);
		prompt.timer = setTimeout(() => this.#close(prompt, {
			allowed: false,
			status: 'timed out',
			how: `No answer within ${this.approvalTimeoutMs / 60_000} minutes`,
			message: `No answer in the Morsel panel to the request to ${request.target}.`,
		}), this.approvalTimeoutMs);
		this.#pending.set(prompt.id, prompt);
		// If the panel can't be shown, the prompt still waits there for the user to open it.
		this.onAsk().catch(() => {});
		return prompt;
	}

	#close(prompt, decision) {
		if (this.#pending.delete(prompt.id)) {
			clearTimeout(prompt.timer);
			prompt.settle(decision);
		}
	}

	// choice: { answer: 'once' | 'deny' | 'remember', scope, morsel: 'this' | 'any', chat: 'this' | 'all' }.
	async answer(id, choice) {
		const prompt = this.#pending.get(id);
		if (!prompt) {
			throw new AnswerError(404, 'This request is no longer waiting for an answer.');
		}
		const { request, classification } = prompt;
		if (choice?.answer === 'deny') {
			this.#close(prompt, { allowed: false, status: 'denied', message: `The user denied the request to ${request.target}.` });
			return;
		}
		if (choice?.answer === 'once') {
			this.#close(prompt, { allowed: true, how: 'You allowed it once' });
			return;
		}
		const scope = classification.scopes.find(each => each.key === choice?.scope);
		if (choice?.answer !== 'remember' || classification.verdict !== 'ask-sticky' || !scope) {
			throw new AnswerError(400, 'This request can only be allowed once or denied.');
		}
		const thisMorsel = choice.morsel === 'this';
		if (thisMorsel && request.from.morsel === undefined) {
			throw new AnswerError(400, "This request doesn't say which Morsel it's from, so it can't be allowed for just that Morsel.");
		}
		const grant = await this.grants.add({
			kind: request.kind,
			key: scope.key,
			label: scope.label,
			chat: choice.chat === 'all' ? '*' : this.chat,
			morsel: thisMorsel ? request.from.morsel : '*',
			...(thisMorsel && { morselTitle: request.from.morselTitle }),
		});
		this.#close(prompt, { allowed: true, how: `You allowed it from now on: ${this.describe(grant)}` });
		// Other requests waiting for an answer that the new approval covers go ahead too.
		for (const other of [...this.#pending.values()]) {
			if (other.classification.verdict === 'ask-sticky' && this.#covers(grant, other.request, other.classification)) {
				this.#close(other, { allowed: true, how: `Remembered approval: ${this.describe(grant)}` });
			}
		}
	}

	async revoke(id) {
		await this.grants.remove(id);
	}

	// Describes an approval that covers a request, so "this Morsel" is the Morsel the request
	// says it's from.
	describe(grant) {
		return `${grant.label} (${grant.morsel === '*' ? 'any Morsel' : 'this Morsel'}, ${this.#where(grant)})`;
	}

	#where(grant) {
		return grant.chat === '*' ? 'all chats' : grant.chat === this.chat ? 'this chat' : 'another chat';
	}

	// What the panel shows: this chat's log, the requests waiting for an answer and all
	// remembered approvals.
	async state() {
		let grants = [];
		let grantsError;
		try {
			grants = (await this.grants.list()).map(grant => ({ ...grant, where: this.#where(grant) }));
		} catch (error) {
			grantsError = `Couldn't read ${this.grants.file}: ${error.message}`;
		}
		return {
			entries: this.log,
			approvals: [...this.#pending.values()].map(({ id, time, request, classification }) => ({
				id,
				time,
				kind: request.kind,
				from: request.from,
				verdict: classification.verdict,
				reason: classification.reason,
				display: classification.display,
				scopes: classification.scopes,
			})),
			grants,
			grantsFile: this.grants.file,
			grantsError,
		};
	}
}
