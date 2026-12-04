// File watches for Morsels. A Morsel frame watches files and folders it was allowed to (disk.mjs),
// and its page collects what changed with one call held open at a time (next), however many it
// watches: the call returns as soon as changes are ready, or with none after a while. Between
// calls, changes wait for the frame, up to a limit for each watch, past which the frame is told
// only to look again. Watches of the same folder share one watcher from the operating system, and
// a watch of a file watches its folder, so a save that replaces the file is seen. A frame that
// stops calling is gone, and its watches end.
import { randomUUID } from 'node:crypto';
import { watch as watchFolder } from 'node:fs';
import { lstat, stat } from 'node:fs/promises';
import path from 'node:path';
import { keyOf } from './workspaces.mjs';

export const WATCH_LIMITS = Object.freeze({
	// Watches one frame can have at once.
	perFrame: 32,
	// Watchers from the operating system in all, shared by every frame.
	watchers: 64,
	// Changed paths that wait for a frame, for each watch. Past this, the frame gets 'overflow'
	// for the watch instead.
	queued: 256,
	// How long changes gather before they're sent, and the least time between two sends to a
	// frame, so a stream of changes costs a frame at most one call a second.
	settleMs: 200,
	gapMs: 1_000,
	// How long a call waits for changes, and how long a frame can go without calling before its
	// watches end.
	waitMs: 50_000,
	idleMs: 120_000,
});

const identityOf = info => `${info.dev}:${info.ino}`;

export class WatchManager {
	#frames = new Map();
	#sources = new Map();
	#watches = new Map();

	// limits: changes to WATCH_LIMITS. watch: fs.watch, or a stand-in for tests. onEnd(watch,
	// reason): called when a watch ends other than by the Morsel or its page stopping it.
	// onChange(): called whenever a watch starts or ends.
	constructor({ limits, watch = watchFolder, onEnd, onChange } = {}) {
		this.limits = { ...WATCH_LIMITS, ...limits };
		this.watchFolder = watch;
		this.onEnd = onEnd;
		this.onChange = onChange;
	}

	// Throws if the frame can't have another watch.
	room(caller) {
		if ((this.#frames.get(caller)?.watches.size ?? 0) >= this.limits.perFrame) {
			throw new Error(`This Morsel is already watching ${this.limits.perFrame} files and folders, the most it can at once. Stop watching one first.`);
		}
	}

	// Starts watching what classifyFile checked, { path, identity, kind: 'file' | 'folder' }, for
	// the frame `caller` of the Morsel `morsel`, called `title`. data goes with the watch, for
	// list(). Resolves with { watch, path, kind }, where watch is the new watch's ID.
	async add({ caller, morsel, title, path: target, identity, kind, data }) {
		const folder = kind === 'folder' ? target : path.dirname(target);
		let infos;
		try {
			infos = await Promise.all([stat(target, { bigint: true }), stat(folder, { bigint: true })]);
		} catch (error) {
			throw new Error(`Couldn't watch ${target} (${error.code ?? error.message}).`);
		}
		if (identityOf(infos[0]) !== identity) {
			throw new Error(`Couldn't watch ${target}: it changed after it was checked.`);
		}
		this.room(caller);
		const source = this.#source(folder, kind === 'folder', identityOf(infos[1]));
		const frame = this.#frame(caller);
		const watch = { id: randomUUID(), caller, morsel, title, path: target, key: keyOf(target), kind, data, frame, source, changes: new Map(), overflow: false };
		source.watches.add(watch);
		frame.watches.add(watch);
		this.#watches.set(watch.id, watch);
		if (!frame.call) {
			this.#idle(frame);
		}
		this.onChange?.();
		return { watch: watch.id, path: target, kind };
	}

	// Resolves with { changes, watching }: what changed in the frame's watches since its last
	// call, each { watch, path, kind }, and how many of its watches are live or have an end still
	// to tell. kind is 'added' (created, or replaced by another file), 'changed', 'removed',
	// 'overflow' (too many changes to list, so look again at all the watch covers) or 'ended'
	// (with a reason). With wait, waits up to waitMs for changes. A newer call for the frame
	// takes the place of a waiting one, which resolves with no changes, so each frame has at most
	// one call waiting.
	async next(caller, { wait = false, signal } = {}) {
		const frame = this.#frames.get(caller);
		if (!frame) {
			return { changes: [], watching: 0 };
		}
		const call = {};
		frame.call?.wake?.();
		frame.call = call;
		clearTimeout(frame.idle);
		try {
			if (wait && !frame.ready && (frame.watches.size > 0 || this.#pending(frame)) && !signal?.aborted) {
				await new Promise(resolve => {
					let timer;
					call.wake = () => {
						clearTimeout(timer);
						signal?.removeEventListener('abort', call.wake);
						resolve();
					};
					timer = setTimeout(call.wake, this.limits.waitMs);
					signal?.addEventListener('abort', call.wake, { once: true });
				});
			}
			const changes = frame.call === call && frame.ready && !signal?.aborted ? await this.#take(frame) : [];
			return { changes, watching: frame.watches.size + frame.ended.length };
		} finally {
			if (frame.call === call) {
				frame.call = undefined;
				this.#idle(frame);
			}
		}
	}

	// Stops the frame's watches with these IDs, or with 'all', all of them, without telling the
	// frame. Returns how many it has left.
	stop(caller, which) {
		const frame = this.#frames.get(caller);
		if (!frame) {
			return 0;
		}
		for (const watch of [...frame.watches]) {
			if (which === 'all' || (Array.isArray(which) && which.includes(watch.id))) {
				this.#end(watch);
			}
		}
		if (which === 'all') {
			frame.ended = [];
		}
		if (frame.watches.size === 0 && frame.ended.length === 0) {
			frame.call?.wake?.();
		}
		this.#tidy(frame);
		return frame.watches.size;
	}

	// Ends a watch and tells its frame why.
	end(id, reason) {
		const watch = this.#watches.get(id);
		if (watch) {
			this.#end(watch, reason, { tell: true, record: true });
		}
	}

	list() {
		return [...this.#watches.values()].map(({ id, caller, morsel, title, path: watched, kind, data }) => ({ id, caller, morsel, title, path: watched, kind, data }));
	}

	// What the watches cost now: frames with watches, watches, watchers from the operating system,
	// changed paths waiting for frames, and calls waiting for changes.
	stats() {
		const frames = [...this.#frames.values()];
		return {
			frames: frames.length,
			watches: this.#watches.size,
			watchers: this.#sources.size,
			queued: [...this.#watches.values()].reduce((sum, watch) => sum + watch.changes.size, 0),
			waiting: frames.filter(frame => frame.call).length,
		};
	}

	close() {
		for (const watch of [...this.#watches.values()]) {
			this.#end(watch);
		}
		for (const frame of [...this.#frames.values()]) {
			frame.call?.wake?.();
			this.#forget(frame);
		}
	}

	#frame(caller) {
		let frame = this.#frames.get(caller);
		if (!frame) {
			frame = { caller, watches: new Set(), ended: [], ready: false, sent: 0, timer: undefined, idle: undefined, call: undefined };
			this.#frames.set(caller, frame);
		}
		return frame;
	}

	#source(folder, recursive, identity) {
		const key = `${recursive ? 'tree' : 'folder'}:${keyOf(folder)}`;
		const existing = this.#sources.get(key);
		if (existing) {
			return existing;
		}
		if (this.#sources.size >= this.limits.watchers) {
			throw new Error(`Morsels in this chat are already watching ${this.limits.watchers} folders, the most they can at once.`);
		}
		const source = { key, path: folder, recursive, identity, watches: new Set(), checking: undefined };
		try {
			source.watcher = this.watchFolder(folder, { recursive }, (event, name) => this.#event(source, event, name));
		} catch (error) {
			const code = error.code ?? error.message;
			throw new Error(code === 'ENOSPC' || code === 'EMFILE'
				? `Couldn't watch ${folder}: the system's limit on watched folders was reached (${code}).`
				: `Couldn't watch ${folder} (${code}).`);
		}
		source.watcher.on('error', error => this.#lost(source, `Stopped watching ${folder}: ${error.message}`));
		this.#sources.set(key, source);
		return source;
	}

	#event(source, event, name) {
		if (this.#sources.get(source.key) !== source) {
			return;
		}
		const named = typeof name === 'string' && name !== '';
		if (named && path.isAbsolute(name)) {
			// Windows names the watched folder itself when it's removed, thousands of times a
			// second until its watcher closes.
			this.#check(source);
			return;
		}
		const changed = named ? path.join(source.path, name) : undefined;
		const renamed = event === 'rename';
		if (source.recursive) {
			for (const watch of source.watches) {
				// No name means the system lost track of what changed.
				if (changed === undefined) {
					this.#overflow(watch);
				} else {
					this.#queue(watch, changed, renamed);
				}
			}
			return;
		}
		const key = changed === undefined ? undefined : keyOf(changed);
		for (const watch of source.watches) {
			if (key === undefined || key === watch.key) {
				this.#queue(watch, watch.path, renamed);
			}
		}
	}

	#queue(watch, file, renamed) {
		if (watch.overflow) {
			return;
		}
		if (!watch.changes.has(file) && watch.changes.size >= this.limits.queued) {
			this.#overflow(watch);
			return;
		}
		watch.changes.set(file, renamed || watch.changes.get(file) === true);
		this.#schedule(watch.frame);
	}

	#overflow(watch) {
		watch.changes.clear();
		watch.overflow = true;
		this.#schedule(watch.frame);
	}

	#pending(frame) {
		return frame.ended.length > 0 || [...frame.watches].some(watch => watch.overflow || watch.changes.size > 0);
	}

	// Changes are ready settleMs after the first of them, and gapMs after the last send.
	#schedule(frame) {
		if (frame.timer !== undefined || frame.ready) {
			return;
		}
		frame.timer = setTimeout(() => {
			frame.timer = undefined;
			if (this.#pending(frame)) {
				frame.ready = true;
				frame.call?.wake?.();
			}
		}, Math.max(this.limits.settleMs, frame.sent + this.limits.gapMs - Date.now()));
	}

	async #take(frame) {
		frame.ready = false;
		frame.sent = Date.now();
		const touched = new Set([...frame.watches].filter(watch => watch.overflow || watch.changes.size > 0).map(watch => watch.source));
		// A watched folder that was moved goes on being watched where it is now, so its changes
		// would have the wrong paths.
		await Promise.all([...touched].map(source => this.#check(source)));
		const changes = frame.ended.splice(0);
		const looks = [];
		for (const watch of frame.watches) {
			if (watch.overflow) {
				watch.overflow = false;
				changes.push({ watch: watch.id, path: watch.path, kind: 'overflow' });
			}
			for (const [file, renamed] of watch.changes) {
				looks.push(lstat(file).then(() => renamed ? 'added' : 'changed', () => 'removed').then(kind => ({ watch: watch.id, path: file, kind })));
			}
			watch.changes.clear();
		}
		changes.push(...await Promise.all(looks));
		return changes;
	}

	// Ends the source's watches if its folder isn't there any more, or is another folder now.
	#check(source) {
		source.checking ??= stat(source.path, { bigint: true }).then(identityOf, () => undefined).then(identity => {
			source.checking = undefined;
			if (identity !== source.identity) {
				this.#lost(source, `${source.path} was moved or removed`);
			}
		});
		return source.checking;
	}

	#lost(source, reason) {
		if (this.#sources.get(source.key) !== source) {
			return;
		}
		for (const watch of [...source.watches]) {
			this.#end(watch, reason, { tell: true, record: true });
		}
		this.#close(source);
	}

	#close(source) {
		if (this.#sources.get(source.key) === source) {
			this.#sources.delete(source.key);
			source.watcher.close();
		}
	}

	// tell: the frame gets an 'ended' change. record: onEnd is called.
	#end(watch, reason, { tell = false, record = false } = {}) {
		if (!this.#watches.delete(watch.id)) {
			return;
		}
		const { frame, source } = watch;
		frame.watches.delete(watch);
		source.watches.delete(watch);
		if (source.watches.size === 0) {
			this.#close(source);
		}
		if (record) {
			this.onEnd?.(watch, reason);
		}
		if (tell) {
			frame.ended.push({ watch: watch.id, path: watch.path, kind: 'ended', reason });
			this.#schedule(frame);
		} else if (frame.watches.size === 0 && frame.ended.length === 0) {
			// The waiting call returns, so the page stops asking.
			frame.call?.wake?.();
		}
		this.#tidy(frame);
		this.onChange?.();
	}

	#idle(frame) {
		clearTimeout(frame.idle);
		frame.idle = undefined;
		if (!this.#tidy(frame)) {
			frame.idle = setTimeout(() => this.#gone(frame), this.limits.idleMs);
		}
	}

	#gone(frame) {
		for (const watch of [...frame.watches]) {
			this.#end(watch, `The Morsel didn't ask for changes for ${this.limits.idleMs / 1000} seconds`, { record: true });
		}
		this.#forget(frame);
	}

	// Forgets a frame with nothing to watch or tell and no call waiting. Returns whether it did.
	#tidy(frame) {
		if (frame.watches.size > 0 || frame.ended.length > 0 || frame.call) {
			return false;
		}
		this.#forget(frame);
		return true;
	}

	#forget(frame) {
		clearTimeout(frame.timer);
		clearTimeout(frame.idle);
		frame.timer = undefined;
		frame.ready = false;
		if (this.#frames.get(frame.caller) === frame) {
			this.#frames.delete(frame.caller);
		}
	}
}
