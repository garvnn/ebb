# Putting Ebb online

The game is one Node process that serves the page and the multiplayer socket on one port. It has no database.

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

After building, only `dist/` and `package.json` are needed to run it. There is nothing to install on the server besides Node.

## What the host must support

- **WebSockets**, at `/ws`.
- **HTTPS.** Copying and sharing links needs it, and so do secure sockets. Most hosts add it for you.
- **One running copy.** Rooms live in memory, so two copies would split friends between them. Turn off automatic scaling. One process has plenty of room: a full room of eight used 0.3% of a laptop core.
- **Staying awake.** Free tiers that sleep will drop riders. They reconnect on their own, but the first visitor waits.

Static hosts such as GitHub Pages or Netlify can serve `dist/client` for solo play, but not multiplayer.

## With Docker

The included `Dockerfile` works on Fly.io, Railway, Render, Google Cloud Run (set maximum instances to 1) and any server with Docker.

```bash
docker build -t ebb .
```

```bash
docker run -p 8080:8080 ebb
```

- **Render:** New Web Service, choose the repository, it finds the Dockerfile. Health check path: `/healthz`.
- **Railway:** New Project, deploy from the repository. It finds the Dockerfile and sets `PORT`.
- **Fly.io:** `fly launch`, internal port 8080, then `fly scale count 1`.

## On your own server, behind nginx

```nginx
location / {
  proxy_pass http://127.0.0.1:8080;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_read_timeout 120s;
}
```

Run the game with `HOST=127.0.0.1 TRUST_PROXY=1`.

## Settings

All are optional environment variables.

| Name | Default | Purpose |
|---|---|---|
| `PORT` | 8080 | Port to listen on |
| `HOST` | 0.0.0.0 | Address to listen on |
| `PUBLIC_URL` | none | Such as `https://ebb.example`. Gives shared links a preview picture |
| `ALLOWED_ORIGINS` | any | Comma-separated sites allowed to open a socket. Set it to your own address |
| `TRUST_PROXY` | off | Set to 1 behind a proxy, so join limits apply per visitor. Leave off otherwise, since the header can be faked |
| `MAX_ROOMS` | 2000 | Rooms open at once |

## Checking on it

`/healthz` returns `{"ok":true,"rooms":2,"players":5}`.

Deploying a new version drops everyone for a moment. They reconnect to the same room, at the same time of day, where they were.
