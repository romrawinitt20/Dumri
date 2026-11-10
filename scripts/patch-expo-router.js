const fs = require('fs');

const filesToPatch = [
  'node_modules/expo-router/build/fork/getPathFromState.js',
  'node_modules/expo-router/build/fork/getPathFromState-forks.js',
  'node_modules/expo-router/build/global-state/routeInfo.js'
];

const replacement = `const _rawQueryString = __importStar(require("query-string"));
const queryString = {
    stringify(params, opts) {
        const fn = _rawQueryString.stringify || _rawQueryString.default?.stringify;
        if (typeof fn === 'function') return fn(params, opts);
        if (!params) return '';
        return Object.entries(params)
            .filter(([_, v]) => v !== undefined && v !== null)
            .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(String(v)))
            .join('&');
    },
    parse(str, opts) {
        const fn = _rawQueryString.parse || _rawQueryString.default?.parse;
        if (typeof fn === 'function') return fn(str, opts);
        return {};
    }
};`;

for (const f of filesToPatch) {
  if (fs.existsSync(f)) {
    let content = fs.readFileSync(f, 'utf8');
    const target = 'const queryString = __importStar(require("query-string"));';
    if (content.includes(target)) {
      content = content.replace(target, replacement);
      fs.writeFileSync(f, content, 'utf8');
      console.log('Patched:', f);
    } else if (content.includes('_rawQueryString')) {
      console.log('Already patched:', f);
    } else {
      console.log('Target not found in:', f);
    }
  }
}
