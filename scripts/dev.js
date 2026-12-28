/**
 * Локальный сервер для разработки без Vercel.
 * Запуск: npm run dev  →  http://localhost:3000
 *
 * Эмулирует вызовы Яндекс Диалогов, отдаёт index.html и api/*.
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

import aliceHandler from "../api/alice.js";
import healthHandler from "../api/health.js";

function loadDotEnv() {
  const envPath = path.join(root, ".env");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function createMockRes(res) {
  const headers = {};
  return {
    statusCode: 200,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
      res.setHeader(name, value);
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()];
    },
    end(body) {
      res.end(body);
    }
  };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

async function serveStatic(res, pathname) {
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.resolve(root, relative);
  if (!filePath.startsWith(root)) {
    res.statusCode = 403;
    return res.end("Forbidden");
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.statusCode = 404;
    return res.end("Not found");
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME[path.extname(filePath)] || "application/octet-stream");
  fs.createReadStream(filePath).pipe(res);
}

const port = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname === "/api/alice" || url.pathname === "/api/health") {
      req.query = Object.fromEntries(url.searchParams.entries());
      if (req.method === "POST") {
        const body = await readBody(req);
        try {
          req.body = body ? JSON.parse(body) : null;
        } catch {
          req.body = null;
        }
      }
      const handler = url.pathname === "/api/alice" ? aliceHandler : healthHandler;
      return await handler(req, createMockRes(res));
    }

    return await serveStatic(res, url.pathname);
  } catch (error) {
    console.error("[dev]", error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    res.end(JSON.stringify({ ok: false, error: "internal_error" }));
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log("");
  console.log("  Alisa Smart Ultra — локальный сервер");
  console.log(`  Сайт:      http://localhost:${port}`);
  console.log(`  Webhook:   http://localhost:${port}/api/alice`);
  console.log(`  Health:    http://localhost:${port}/api/health?deep=1`);
  console.log("");
  console.log("  Пример запроса к webhook:");
  console.log(`  curl -X POST http://localhost:${port}/api/alice \\`);
  console.log('    -H "Content-Type: application/json" \\');
  console.log('    -d \'{"session":{"new":true,"session_id":"test","message_id":0,"skill_id":"test"},"request":{"command":"привет","type":"SimpleUtterance"},"version":"1.0"}\'');
  console.log("");
});
