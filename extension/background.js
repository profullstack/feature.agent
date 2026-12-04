// The whole extension: the widget does the rest. config.js is written by scripts/build-extension.mjs.
import { installFeatureAgent } from './feature-agent/background.js';
import { API } from './config.js';

installFeatureAgent({ api: API });
