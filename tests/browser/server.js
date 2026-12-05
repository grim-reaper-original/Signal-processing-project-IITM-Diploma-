#!/usr/bin/env node
'use strict';

/*
 * Minimal static file server for the browser tests (Node built-ins only).
 * Serves the repository root exactly as committed: no build, no rewriting.
 *
 *   node tests/browser/server.js [--port 4173]
 *
 * Binds to 127.0.0.1 only. 127.0.0.1 is a secure context, so
 * navigator.mediaDevices.getUserMedia is available, as on localhost.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wav': 'audio/wav',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon'
};

function createServer() {
    return http.createServer((req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405).end();
            return;
        }
        let pathname;
        try {
            pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
        } catch {
            res.writeHead(400).end();
            return;
        }
        if (pathname.endsWith('/')) pathname += 'index.html';
        const file = path.resolve(ROOT, `.${pathname}`);
        if (!file.startsWith(ROOT + path.sep) || file.split(path.sep).includes('.git')) {
            res.writeHead(403).end();
            return;
        }
        fs.stat(file, (error, stat) => {
            if (error || !stat.isFile()) {
                res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
                return;
            }
            res.writeHead(200, {
                'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
                'Content-Length': stat.size,
                'Cache-Control': 'no-store'
            });
            if (req.method === 'HEAD') res.end();
            else fs.createReadStream(file).pipe(res);
        });
    });
}

if (require.main === module) {
    const i = process.argv.indexOf('--port');
    const port = Number(i >= 0 ? process.argv[i + 1] : process.env.P4_PORT || 4173);
    createServer().listen(port, '127.0.0.1', () => {
        process.stdout.write(`DTMF static server: http://127.0.0.1:${port}/ (root ${ROOT})\n`);
    });
}

module.exports = { createServer, ROOT };
