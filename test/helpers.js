'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hadi-test-'));
const rm = d => fs.rmSync(d, { recursive: true, force: true });

// a tiny site shaped like the real Hadista (footer with a "ver" label inside #divMain)
function makeSite(root) {
  const dir = path.join(root, 'site');
  fs.mkdirSync(path.join(dir, 'page', 'sub'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'source'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'config'), 'secret');
  fs.writeFileSync(path.join(dir, 'source', 'Style.css'), 'body{color:red}');
  fs.writeFileSync(path.join(dir, 'index.html'), `<!DOCTYPE html>\r\n<html lang="fa"><head><meta charset="utf-8"><title>Hadista</title></head>\r\n<body>\r\n<main id="divMain">\r\n<h1>Home</h1>\r\n<div class="hd-flex hd-list">\r\n  <a href="#" type="run" url="/page/a.html"> Page A </a>\r\n</div>\r\n<footer>\r\n  <label> 6.7 Beta </label>\r\n  <label>پاییز  1405</label>\r\n</footer>\r\n</main>\r\n</body></html>`);
  fs.writeFileSync(path.join(dir, 'page', 'a.html'), '<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head>\n<body>\n<h1> Page A </h1>\n<small><li><span>hello سلام</span></li></small>\n</body>\n</html>\n');
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

function request(port, method, urlPath, { body, headers = {}, raw } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : null;
    const h = Object.assign({}, headers);
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (data !== null) h['Content-Length'] = Buffer.byteLength(data);
    const r = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: h }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, buf, text: buf.toString('utf8'), json: () => JSON.parse(buf.toString('utf8')) });
      });
    });
    r.on('error', reject);
    if (data !== null) r.write(data);
    r.end();
  });
}

module.exports = { tmp, rm, makeSite, freePort, request };
