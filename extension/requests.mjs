// The request manager decides whether a request from a Morsel may go ahead. It doesn't know
// what kind of request it is: a classifier for each kind (web.mjs for web requests, disk.mjs for
// file reads) describes the request and gives it a verdict, and the manager applies the verdict:
// - block: never allowed, whatever the user has remembered.
// - allow: always allowed.
// - ask: the user is asked every time.
// - ask-sticky: the user is asked unless a remembered approval covers the request, and can
//   allow it from now on for one of the request's scopes, for this Morsel or any Morsel, in
//   this chat, this workspace or everywhere. Approvals for this Morsel are kept with the
//   Morsel; approvals for any Morsel are kept in the shared grants file.
// A request the user has to answer waits on a prompt, which the Morsel frames that sent it
// watch for, show and answer.
// It also keeps this chat's activity: what happened to each Morsel, its requests and its
// approvals. Each Morsel's page shows its own; the model reads it with morsel_activity.
import { createHash, randomUUID } from 'node:crypto';
import { appliesIn } from './grants.mjs';

// Entries kept for each Morsel, so a busy Morsel can't push out the others', and in all. A
// Morsel's page gets all of its Morsel's.
const MORSEL_LOG_LIMIT = 50;
const LOG_LIMIT = 1000;
const WATCH_MS = 50_000;

export class RequestManager {
	#pending = new Map();
	#nextEntryId = 1;
	#watchers = new Set();
	log = [];

	// chat: this chat's ID. workspace(): resolves with this chat's workspace key. grants: a
	// GrantStore, for approvals for any Morsel. morsels: a MorselStore, for approvals for one
	// Morsel. watches(): this chat's file watches, each { id, caller, morsel, path }, for the
	// pages to show; call changed() when they change.
	constructor({ chat, workspace, grants, morsels, approvalTimeoutMs, watches }) {
		this.chat = chat;
		this.workspace = workspace;
		this.grants = grants;
		this.morsels = morsels;
		this.approvalTimeoutMs = approvalTimeoutMs;
		this.watches = watches;
	}

	// entry: { kind, morsel, caller, ... }. morsel is the ID of the Morsel it's about; caller,
	// for a request from a Morsel with no ID, is the frame that sent it.
	record(entry) {
		const item = { id: this.#nextEntryId++, time: new Date().toISOString(), ...entry };
		this.log.push(item);
		const owner = logOwner(item);
		if (this.log.filter(each => logOwner(each) === owner).length > MORSEL_LOG_LIMIT) {
			this.log.splice(this.log.findIndex(each => logOwner(each) === owner), 1);
		}
		if (this.log.length > LOG_LIMIT) {
			this.log.shift();
		}
		this.#changed();
		return item;
	}

	update(entry, fields) {
		Object.assign(entry, fields);
		this.#changed();
	}

	// Checks a request and runs it if it's allowed.
	// - request: { kind, action, target, about, from: { chat, workspace, morsel, morselTitle,
	//   stored }, caller, chain }, where about names the request in messages for the Morsel (by
	//   default "the request to <target>"), caller is the ID of the Morsel frame that sent it,
	//   which shows its prompt, and chain is shared by a request and the requests its redirects
	//   lead to.
	// - classify(): resolves with the classifier's result: { verdict, reason, display, scopes,
	//   covers, checked }, where covers lists the keys of the remembered approvals that cover the
	//   request, if there are more than its scopes' (a folder's covers the files in it), and
	//   checked is the form of the request the classifier checked.
	// - execute(checked, signal, { remembered }): carries out the request and resolves with
	//   { result, summary }. remembered is true when a remembered approval allowed it, rather
	//   than a rule or the user's answer for just this request.
	// Resolves with the result, or rejects with a message for the Morsel. The log entry's
	// decision says what allowed or refused the request where its status doesn't already, and
	// its ms is how long the request took once allowed, not counting the wait for an answer.
	async run(request, { classify, execute }, signal) {
		const entry = this.record({
			kind: request.kind,
			morsel: request.from.morsel,
			caller: request.caller,
			chain: request.chain,
			what: `${request.action} ${request.target}`,
			from: request.from,
			status: 'checking',
		});
		let classification;
		try {
			classification = await classify();
		} catch (error) {
			this.update(entry, { status: 'failed', detail: error.message });
			throw error;
		}
		this.update(entry, { what: classification.display?.title ?? entry.what });
		const decision = await this.#decide(request, classification, entry, signal);
		if (decision.how) {
			entry.decision = decision.how;
		}
		if (!decision.allowed) {
			this.update(entry, { status: decision.status });
			throw new Error(decision.message);
		}
		this.update(entry, { status: 'in progress' });
		const started = Date.now();
		try {
			const { result, summary } = await execute(classification.checked, signal, { remembered: decision.remembered === true });
			this.update(entry, { status: 'ok', ms: Date.now() - started, summary });
			return result;
		} catch (error) {
			if (signal.aborted) {
				this.update(entry, { status: 'cancelled', ms: Date.now() - started });
				throw new Error('The Morsel cancelled the request.');
			}
			this.update(entry, { status: error.status ?? 'failed', ms: Date.now() - started, detail: error.detail ?? error.message });
			throw error;
		}
	}

	async #decide(request, classification, entry, signal) {
		const { verdict, reason } = classification;
		if (verdict === 'allow') {
			return { allowed: true, how: `Allowed by rule: ${reason}` };
		}
		if (verdict === 'ask-sticky') {
			const grant = (await this.#approvalsFor(request.from.morsel)).find(each => this.#covers(each, request, classification));
			if (grant) {
				return { allowed: true, remembered: true, how: `Remembered approval: ${this.describe(grant, request.from)}` };
			}
		}
		if (verdict === 'ask' || verdict === 'ask-sticky') {
			this.update(entry, { status: 'waiting for approval' });
			return this.#ask(request, classification, signal);
		}
		const why = verdict === 'block' ? reason : `unknown verdict "${verdict}"`;
		return { allowed: false, status: 'blocked', how: why, message: `${sentence(about(request))} was blocked: ${why}.` };
	}

	// The remembered approvals that could cover a Morsel's requests, in any chat: its own,
	// marked with its ID, and those for any Morsel. One that can't be read doesn't apply, so the
	// user is asked.
	async #approvalsFor(morsel) {
		const any = (await this.grants.list().catch(() => [])).filter(grant => grant.morsel === '*');
		const own = morsel === undefined ? [] : await this.morsels.approvals(morsel).catch(() => []);
		return [...own.map(approval => ({ ...approval, morsel })), ...any];
	}

	// Whether a remembered approval still covers a request it allowed, such as a file watch that
	// lasts after an approval is revoked.
	async covered(request, classification) {
		return (await this.#approvalsFor(request.from.morsel)).some(grant => this.#covers(grant, request, classification));
	}

	#covers(grant, request, classification) {
		return grant.kind === request.kind
			&& (classification.covers ?? classification.scopes.map(scope => scope.key)).includes(grant.key)
			&& appliesIn(grant, request.from)
			&& (grant.morsel === '*' || (request.from.morsel !== undefined && grant.morsel === request.from.morsel));
	}

	// Identical requests waiting at the same time share one prompt, which shows in each Morsel
	// frame waiting on it.
	async #ask(request, classification, signal) {
		const cancelled = { allowed: false, status: 'cancelled', message: 'The Morsel cancelled the request.' };
		if (signal.aborted) {
			return cancelled;
		}
		const key = JSON.stringify([request.kind, request.action, request.target, request.from.morsel ?? null, classification.display]);
		const prompt = [...this.#pending.values()].find(each => each.key === key) ?? this.#openPrompt(request, classification, key);
		prompt.callers.push(request.caller);
		this.#changed();
		let onAbort;
		const aborted = new Promise(resolve => {
			onAbort = () => resolve(cancelled);
			signal.addEventListener('abort', onAbort, { once: true });
		});
		try {
			return await Promise.race([prompt.decision, aborted]);
		} finally {
			signal.removeEventListener('abort', onAbort);
			prompt.callers.splice(prompt.callers.indexOf(request.caller), 1);
			if (prompt.callers.length === 0) {
				this.#close(prompt, cancelled);
			} else if (this.#pending.has(prompt.id)) {
				this.#changed();
			}
		}
	}

	#openPrompt(request, classification, key) {
		const prompt = { id: randomUUID(), key, request, classification, time: new Date().toISOString(), callers: [] };
		prompt.decision = new Promise(resolve => prompt.settle = resolve);
		prompt.timer = setTimeout(() => this.#close(prompt, {
			allowed: false,
			status: 'timed out',
			how: `No answer within ${this.approvalTimeoutMs / 60_000} minutes`,
			message: `${sentence(about(request))} wasn't answered within ${this.approvalTimeoutMs / 60_000} minutes.`,
		}), this.approvalTimeoutMs);
		this.#pending.set(prompt.id, prompt);
		return prompt;
	}

	#close(prompt, decision) {
		if (this.#pending.delete(prompt.id)) {
			clearTimeout(prompt.timer);
			prompt.settle(decision);
			this.#changed();
		}
	}

	#changed() {
		for (const wake of [...this.#watchers]) {
			wake();
		}
	}

	// Tells the pages waiting for changes that something they show changed outside the manager.
	changed() {
		this.#changed();
	}

	// What one Morsel frame's page shows: the prompts the frame's requests are waiting on, the
	// Morsel's recent activity in this chat, the remembered approvals that apply to it in this
	// chat, and the files and folders it watches in this chat. morsel is the Morsel's ID, if it
	// has one; otherwise its activity and watches are matched by the frame. The result's version
	// changes whenever what it shows does. With `wait` and the version the page already has,
	// holds until it changes, `waitMs` passes or `signal` aborts.
	async watch({ caller, morsel }, version, { wait = false, waitMs = WATCH_MS, signal } = {}) {
		// The listener is in place before each look, so a change during one isn't missed.
		let dirty = false;
		let ended = !wait;
		let wake;
		const listener = () => {
			dirty = true;
			wake?.();
		};
		const end = () => {
			ended = true;
			wake?.();
		};
		this.#watchers.add(listener);
		const timer = wait ? setTimeout(end, waitMs) : undefined;
		signal?.addEventListener('abort', end, { once: true });
		try {
			for (;;) {
				dirty = false;
				const view = await this.#view(caller, morsel);
				if (ended || signal?.aborted || view.version !== version) {
					return view;
				}
				if (!dirty) {
					await new Promise(resolve => wake = resolve);
					wake = undefined;
				}
			}
		} finally {
			clearTimeout(timer);
			signal?.removeEventListener('abort', end);
			this.#watchers.delete(listener);
		}
	}

	async #view(caller, morsel) {
		const prompts = [...this.#pending.values()]
			.filter(prompt => prompt.callers.includes(caller))
			.map(({ id, time, request, classification }) => ({
				id,
				time,
				kind: request.kind,
				from: request.from,
				verdict: classification.verdict,
				reason: classification.reason,
				display: classification.display,
				scopes: classification.scopes,
			}));
		const activity = this.log
			.filter(entry => morsel !== undefined ? entry.morsel === morsel : entry.morsel === undefined && entry.caller === caller)
			.map(({ from, caller: _caller, ...entry }) => entry);
		const watching = (this.watches?.() ?? [])
			.filter(watch => morsel !== undefined ? watch.morsel === morsel : watch.morsel === undefined && watch.caller === caller)
			.map(({ id, path }) => ({ id, path }))
			.sort((a, b) => a.path.localeCompare(b.path));
		const here = { chat: this.chat, workspace: await this.workspace() };
		const approvals = (await this.#approvalsFor(morsel))
			.filter(grant => appliesIn(grant, here))
			.map(grant => ({ id: grant.id, label: grant.label, where: this.#where(grant, here), own: grant.morsel !== '*' }));
		const view = { prompts, activity, approvals, watching };
		return { version: createHash('sha256').update(JSON.stringify(view)).digest('base64url').slice(0, 16), ...view };
	}

	// This chat's activity, newest last, for the model: all of it, or one Morsel's.
	activity(morsel, limit = 50) {
		return this.log.filter(entry => morsel === undefined || entry.morsel === morsel).slice(-limit);
	}

	// choice: { answer: 'once' | 'deny' | 'remember', scope, morsel: 'this' | 'any',
	// where: 'chat' | 'workspace' | 'everywhere' }.
	async answer(id, choice) {
		const prompt = this.#pending.get(id);
		if (!prompt) {
			throw new Error('This request is no longer waiting for an answer.');
		}
		const { request, classification } = prompt;
		if (choice?.answer === 'deny') {
			this.#close(prompt, { allowed: false, status: 'denied', message: `The user denied ${about(request)}.` });
			return;
		}
		if (choice?.answer === 'once') {
			this.#close(prompt, { allowed: true, how: 'You allowed it once' });
			return;
		}
		const scope = classification.scopes.find(each => each.key === choice?.scope);
		if (choice?.answer !== 'remember' || classification.verdict !== 'ask-sticky' || !scope) {
			throw new Error('This request can only be allowed once or denied.');
		}
		const thisMorsel = choice.morsel === 'this';
		if (thisMorsel && request.from.morsel === undefined) {
			throw new Error("This request doesn't say which Morsel it's from, so it can't be allowed for just that Morsel.");
		}
		if (!['chat', 'workspace', 'everywhere'].includes(choice.where)) {
			throw new Error('Choose where to allow it: in this chat, this workspace or everywhere.');
		}
		// Without its workspace, an approval for this chat or workspace would apply everywhere.
		const { chat, workspace } = request.from;
		if (choice.where !== 'everywhere' && (typeof chat !== 'string' || typeof workspace !== 'string')) {
			throw new Error("This chat's workspace isn't known, so the request can only be allowed once or everywhere.");
		}
		const approval = {
			kind: request.kind,
			key: scope.key,
			label: scope.label,
			...choice.where !== 'everywhere' && { workspace },
			...choice.where === 'chat' && { chat },
		};
		const grant = thisMorsel
			? { ...await this.morsels.addApproval(request.from.morsel, approval), morsel: request.from.morsel }
			: await this.grants.add({ ...approval, morsel: '*' });
		this.record({ kind: 'approval', morsel: request.from.morsel, caller: request.caller, action: 'remembered', what: this.describe(grant, request.from) });
		this.#close(prompt, { allowed: true, remembered: true, how: `You allowed it from now on: ${this.describe(grant, request.from)}` });
		// Other requests waiting for an answer that the new approval covers go ahead too.
		for (const other of [...this.#pending.values()]) {
			if (other.classification.verdict === 'ask-sticky' && this.#covers(grant, other.request, other.classification)) {
				this.#close(other, { allowed: true, remembered: true, how: `Remembered approval: ${this.describe(grant, other.request.from)}` });
			}
		}
	}

	// Revokes an approval for any Morsel, or with `morsel`, one of that Morsel's own approvals.
	async revoke(id, morsel) {
		const here = { chat: this.chat, workspace: await this.workspace() };
		const removed = morsel === undefined
			? (await this.grants.removeWhere(grant => grant.id === id && grant.morsel === '*'))[0]
			: await this.morsels.removeApproval(morsel, id);
		if (removed) {
			this.record({ kind: 'approval', morsel, action: 'revoked', what: this.describe({ ...removed, morsel: morsel ?? '*' }, here) });
		}
	}

	// Describes an approval that covers a request from `here`, the chat and workspace the request
	// is from, so "this Morsel" is the Morsel the request is from.
	describe(grant, here) {
		return `${grant.label} (${grant.morsel === '*' ? 'any Morsel' : 'this Morsel'}, ${this.#where(grant, here)})`;
	}

	#where(grant, { chat, workspace }) {
		return grant.chat !== undefined ? (grant.chat === chat ? 'this chat' : 'another chat')
			: grant.workspace !== undefined ? (grant.workspace === workspace ? 'this workspace' : 'another workspace')
			: 'everywhere';
	}

	// What the canvas shows: the remembered approvals for any Morsel that can apply in this
	// chat's workspace.
	async state() {
		const here = { chat: this.chat, workspace: await this.workspace() };
		let grants = [];
		let grantsError;
		try {
			grants = (await this.grants.list())
				.filter(grant => grant.morsel === '*' && (grant.workspace === undefined || grant.workspace === here.workspace))
				.map(grant => ({ ...grant, where: this.#where(grant, here) }));
		} catch (error) {
			grantsError = `Couldn't read ${this.grants.file}: ${error.message}`;
		}
		return { grants, grantsFile: this.grants.file, grantsError };
	}
}

function logOwner(entry) {
	return entry.morsel ?? entry.caller ?? '';
}

const about = request => request.about ?? `the request to ${request.target}`;
const sentence = text => text.charAt(0).toUpperCase() + text.slice(1);
