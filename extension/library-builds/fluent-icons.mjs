// The Fluent UI System Icons (MIT) that ship inside Morsel's AntV Infographic library, by their
// Fluent names, and the words AntV-style icon phrases use for them. The build reads each icon's
// 24px regular SVG from @fluentui/svg-icons.

export const ICON_NAMES = `
accessibility add alert apps archive arrow_clockwise arrow_counterclockwise arrow_down arrow_left
arrow_repeat_all arrow_right arrow_sync arrow_trending arrow_trending_down arrow_up arrow_upload
arrow_download attach beaker book book_open bot box brain_circuit branch briefcase bug building
building_bank calculator calendar calendar_checkmark camera certificate chart_multiple chat
chat_multiple checkbox_checked checkmark checkmark_circle chevron_right circle clipboard
clipboard_task clock cloud cloud_arrow_up code code_block color comment compass_northwest
contact_card copy cube cursor data_area data_bar_vertical data_funnel data_histogram data_line
data_pie data_scatter data_trending database database_search delete design_ideas desktop diamond
dismiss_circle document document_text door earth edit emoji error_circle eye filter fire flag flash
flow folder food games gauge gift globe hand_right handshake hat_graduation headphones heart history
home hourglass image important info key keyboard laptop layer lightbulb link list location
lock_closed lock_open mail map megaphone mic money money_hand notebook options organization
paint_brush people people_audience people_team person person_add phone plug_connected poll power
presenter print puzzle_piece question_circle receipt record rocket ruler savings scales search send
server settings shapes share shield shield_checkmark shield_error shopping_bag sparkle speaker_2 star
stethoscope storage table tag target target_arrow task_list_ltr text_bullet_list_ltr thumb_like
thumb_dislike timer toolbox trophy vehicle_car vehicle_truck video wallet warning weather_sunny
wifi_1 window wrench
`.trim().split(/\s+/);

// Words in icon phrases, mapped to the Fluent word or name to use instead.
export const ICON_WORDS = {
	user: 'person', users: 'people', member: 'person', customer: 'person', team: 'people_team',
	audience: 'people_audience', group: 'people', org: 'organization', company: 'building',
	check: 'checkmark', done: 'checkmark_circle', ok: 'checkmark_circle', success: 'checkmark_circle',
	complete: 'checkmark_circle', approve: 'checkmark_circle', verified: 'shield_checkmark',
	risk: 'warning', danger: 'warning', caution: 'warning', error: 'error_circle',
	fail: 'dismiss_circle', close: 'dismiss_circle', cancel: 'dismiss_circle', help: 'question_circle',
	question: 'question_circle', idea: 'lightbulb', insight: 'lightbulb', bulb: 'lightbulb',
	goal: 'target', aim: 'target', focus: 'target', objective: 'target', growth: 'arrow_trending',
	increase: 'arrow_trending', up: 'arrow_up', trend: 'data_trending', decline: 'arrow_trending_down',
	chart: 'data_bar_vertical', bar: 'data_bar_vertical', analytics: 'data_area', analysis: 'data_area',
	statistics: 'data_histogram', metrics: 'gauge', kpi: 'gauge', performance: 'gauge', speed: 'flash',
	fast: 'flash', quick: 'flash', energy: 'flash', pie: 'data_pie', line: 'data_line', funnel: 'data_funnel',
	data: 'database', db: 'database', api: 'plug_connected', integration: 'plug_connected',
	connect: 'plug_connected', network: 'globe', internet: 'globe', web: 'globe', world: 'earth',
	ai: 'sparkle', magic: 'sparkle', smart: 'brain_circuit', brain: 'brain_circuit', model: 'brain_circuit',
	robot: 'bot', automation: 'bot', process: 'flow', workflow: 'flow', pipeline: 'flow',
	sync: 'arrow_sync', cycle: 'arrow_repeat_all', loop: 'arrow_repeat_all', repeat: 'arrow_repeat_all',
	refresh: 'arrow_clockwise', deploy: 'rocket', launch: 'rocket', release: 'rocket', start: 'rocket',
	ship: 'rocket', build: 'wrench', tool: 'wrench', tools: 'toolbox', fix: 'wrench', maintenance: 'wrench',
	config: 'settings', configuration: 'settings', setting: 'settings', gear: 'settings', cog: 'settings',
	security: 'shield', secure: 'shield', protect: 'shield', protection: 'shield', safe: 'shield',
	privacy: 'lock_closed', lock: 'lock_closed', locked: 'lock_closed', unlock: 'lock_open',
	password: 'key', auth: 'key', authentication: 'key', access: 'key', permission: 'key',
	login: 'door', logout: 'door', entry: 'door', doc: 'document', docs: 'document', file: 'document',
	report: 'document_text', text: 'document_text', note: 'notebook', notes: 'notebook', page: 'document',
	email: 'mail', message: 'chat', messages: 'chat_multiple', conversation: 'chat_multiple',
	feedback: 'comment', review: 'comment', discuss: 'chat_multiple', announce: 'megaphone',
	marketing: 'megaphone', promote: 'megaphone', voice: 'mic', talk: 'mic', present: 'presenter',
	presentation: 'presenter', meeting: 'people_audience', learn: 'hat_graduation', learning: 'hat_graduation',
	education: 'hat_graduation', training: 'hat_graduation', school: 'hat_graduation', study: 'book_open',
	read: 'book_open', knowledge: 'book', research: 'beaker', experiment: 'beaker', test: 'beaker',
	science: 'beaker', lab: 'beaker', health: 'stethoscope', medical: 'stethoscope', care: 'heart',
	love: 'heart', like: 'thumb_like', dislike: 'thumb_dislike', favorite: 'star', rating: 'star',
	quality: 'star', best: 'trophy', win: 'trophy', winner: 'trophy', achievement: 'trophy',
	award: 'trophy', prize: 'trophy', reward: 'gift', bonus: 'gift', cash: 'money',
	cost: 'money', price: 'tag', pricing: 'tag', label: 'tag', revenue: 'money_hand', income: 'money_hand',
	payment: 'wallet', pay: 'wallet', finance: 'building_bank', bank: 'building_bank', budget: 'calculator',
	save: 'savings', invest: 'savings', buy: 'shopping_bag', shop: 'shopping_bag',
	sales: 'shopping_bag', order: 'receipt', invoice: 'receipt', law: 'scales', legal: 'scales',
	balance: 'scales', compare: 'scales', deal: 'handshake', partner: 'handshake',
	partnership: 'handshake', agreement: 'handshake', time: 'clock', schedule: 'calendar', date: 'calendar',
	deadline: 'hourglass', wait: 'hourglass', duration: 'timer', past: 'history',
	plan: 'clipboard_task', planning: 'clipboard_task', task: 'task_list_ltr', tasks: 'task_list_ltr',
	todo: 'task_list_ltr', checklist: 'clipboard_task', step: 'arrow_right',
	next: 'arrow_right', forward: 'arrow_right', back: 'arrow_left', down: 'arrow_down',
	upload: 'arrow_upload', download: 'arrow_download', find: 'search', discover: 'search',
	explore: 'compass_northwest', direction: 'compass_northwest', navigation: 'compass_northwest',
	place: 'location', house: 'home', office: 'building', factory: 'building', car: 'vehicle_car',
	truck: 'vehicle_truck', delivery: 'vehicle_truck', logistics: 'vehicle_truck', shipping: 'vehicle_truck',
	infrastructure: 'server', backup: 'cloud_arrow_up', computer: 'desktop',
	pc: 'desktop', device: 'laptop', mobile: 'phone', app: 'apps', platform: 'layer',
	stack: 'layer', layers: 'layer', module: 'cube', component: 'puzzle_piece', plugin: 'puzzle_piece',
	piece: 'puzzle_piece', solution: 'puzzle_piece', package: 'box', product: 'box', inventory: 'box',
	coding: 'code', develop: 'code', development: 'code', programming: 'code', dev: 'code',
	debug: 'bug', issue: 'bug', git: 'branch', version: 'branch', design: 'design_ideas',
	creative: 'paint_brush', art: 'paint_brush', paint: 'paint_brush', photo: 'camera', picture: 'image',
	music: 'headphones', audio: 'speaker_2', sound: 'speaker_2', game: 'games', fun: 'emoji',
	happy: 'emoji', smile: 'emoji', view: 'eye', visibility: 'eye', monitor: 'eye', watch: 'eye',
	observe: 'eye', choice: 'options', hot: 'fire', premium: 'diamond', value: 'diamond',
	license: 'certificate', certified: 'certificate', milestone: 'flag', finish: 'flag',
	vote: 'poll', survey: 'poll', structure: 'organization', hierarchy: 'organization',
	tree: 'organization', new: 'add', create: 'add', plus: 'add', write: 'edit', update: 'edit',
	remove: 'delete', trash: 'delete', priority: 'important', information: 'info', sun: 'weather_sunny',
	weather: 'weather_sunny', wifi: 'wifi_1', wireless: 'wifi_1', input: 'keyboard', click: 'cursor',
	hand: 'hand_right', stop: 'hand_right', measure: 'ruler', inclusive: 'accessibility',
};

export const DEFAULT_ICON = 'circle';

// The icon for an icon phrase such as "shield check", "rocket launch" or "users": the Fluent
// name the phrase's words make as they are, then with their mapped words, then the name for each
// word, first word first.
export function iconName(phrase, names) {
	const words = String(phrase).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
	const word = each => ICON_WORDS[each] ?? each;
	for (const name of [words.join('_'), words.map(word).join('_'), ...words.map(word)]) {
		if (names.has(name)) {
			return name;
		}
	}
	return DEFAULT_ICON;
}
