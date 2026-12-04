// Morsel's build of AntV Infographic. The build bundles it into one script that defines the
// global AntVInfographic, like the library's own build. Unlike that build, it loads nothing from
// the web: the build leaves out the library's web fonts and its icon search service, which would
// send item text to a third party, and icons come from the Fluent icons built in here.
import * as Infographic from '@antv/infographic';
import icons from 'morsel:fluent-icons';
import { iconName } from './fluent-icons.mjs';

const names = new Set(Object.keys(icons));

// An icon written as a phrase, such as "shield check", gets the nearest Fluent icon, or a plain
// one. Icons take their colour from the infographic.
Infographic.registerResourceLoader(async config => Infographic.loadSVGResource(
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${icons[iconName(config.data, names)]}</svg>`));

// Text is measured and drawn in the editor's font, which the Morsel's theme gives.
const font = getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim();
Infographic.setDefaultFont(font || 'sans-serif');

export * from '@antv/infographic';
