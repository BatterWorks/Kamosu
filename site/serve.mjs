// `just site-preview` (#793): serves the built site to the LAN and tells the
// browser to cache nothing, so a phone always shows the latest build. Only
// the built folder is served. A page's plain-text copy is sent as text, and a
// folder's address answers with its index.html, as the public host will.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.txt': 'text/plain; charset=utf-8',
	'.md': 'text/markdown; charset=utf-8',
	'.xml': 'application/xml',
	'.pf_meta': 'application/octet-stream',
	'.pf_index': 'application/octet-stream',
	'.pf_fragment': 'application/octet-stream',
	'.wasm': 'application/wasm',
};

/** The file an address asks for inside `root`, or nothing. */
export function fileFor(root, url) {
	let wanted;
	try {
		wanted = decodeURIComponent(new URL(url, 'http://preview').pathname);
	} catch {
		return undefined;
	}
	const found = path.resolve(root, `.${wanted}`);
	if (found !== root && !found.startsWith(root + path.sep)) return undefined;
	if (fs.existsSync(found) && fs.statSync(found).isDirectory()) {
		const index = path.join(found, 'index.html');
		return fs.existsSync(index) ? index : undefined;
	}
	return fs.existsSync(found) ? found : undefined;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
	const root = path.resolve(process.argv[2] ?? 'dist');
	const port = Number(process.argv[3]);
	if (!fs.existsSync(root) || !Number.isInteger(port)) {
		console.error('usage: node serve.mjs <built folder> <port>');
		process.exit(2);
	}
	http
		.createServer((request, response) => {
			const file = fileFor(root, request.url ?? '/');
			const headers = { 'Cache-Control': 'no-store' };
			if (!file) {
				const missing = path.join(root, '404.html');
				response.writeHead(404, { ...headers, 'Content-Type': TYPES['.html'] });
				response.end(fs.existsSync(missing) ? fs.readFileSync(missing) : 'Not found');
				return;
			}
			const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
			response.writeHead(200, { ...headers, 'Content-Type': type });
			fs.createReadStream(file).pipe(response);
		})
		.listen(port, '0.0.0.0', () => console.log(`serving ${root} on 0.0.0.0:${port}`));
}
