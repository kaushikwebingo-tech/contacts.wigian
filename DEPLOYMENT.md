# Deploy Webingo on a VPS

Run the app as one Node.js 24 LTS process on a Linux VPS. The frontend is plain HTML, CSS and JavaScript served by Node. SQLite stores sessions, media references and WhatsApp send state. Your business API owns staff and contact records. Gemini reads both sides of the card, ImageKit stores photos and voice notes, and 11za sends the WhatsApp template. [Node.js release schedule](https://nodejs.org/en/about/previous-releases)

## 1. Prepare the server

1. Point your app subdomain at the VPS and provision a TLS certificate with your ACME client. Keep SSH and HTTPS reachable. HTTP port 80 is also needed if you use the HTTP-01 certificate challenge. Leave the app's port 3000 on loopback. Camera and microphone access on phones requires HTTPS. [Let's Encrypt challenge types](https://letsencrypt.org/docs/challenge-types/) · [Browser camera requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#security)
2. Install Node.js 24 LTS and Nginx. Place the project at `/opt/webingo`. Copy the source and lockfile. Exclude the local `.env`, `node_modules`, and demo database.
3. In the project directory run `npm ci`, `npm test`, then `npm prune --omit=dev`. Locate the Node binary using `command -v node` and use that absolute path in the service unit. For the example below, the production paths are `/opt/webingo` for source and `/var/lib/webingo` for persistent database state.

## 2. Configure the app

Use your secret manager or a root-owned `/etc/webingo.env` with mode `0600`. Use [.env.example](.env.example) as the provider settings reference. Populate these base settings with your deployment values.

```dotenv
APP_MODE=production
HOST=127.0.0.1
PORT=3000
APP_ORIGIN=https://contacts.example.com
BUSINESS_API_BASE_URL=https://api.example.com
DATABASE_PATH=/var/lib/webingo/webingo.sqlite
DEFAULT_COUNTRY=IN
MEDIA_STORAGE=imagekit
IMAGEKIT_URL_ENDPOINT=https://ik.imagekit.io/webingo
```

Set `STAFF_PROXY_KEY` to a random value of at least 32 characters. Add `IMAGEKIT_PRIVATE_KEY`, `GEMINI_API_KEY`, the `WA_*` template settings, `CALENDLY_URL` and `BROWSER_DOWNLOAD_URL`. Set `BUSINESS_API_TOKEN` to the Bearer service token. Set `BUSINESS_API_BASE_URL` to the HTTPS base before `/v1`. For an endpoint at `https://api.example.com/bridge/v1/contacts`, use `https://api.example.com/bridge`. The Node adapter appends the three contract routes. Rotate the previously shared ImageKit key before using this setup with actual attendee media.

## 3. Run as a service

Create a dedicated system user and group named `webingo`. Give that account read access to `/opt/webingo`. Save the unit as `/etc/systemd/system/webingo.service`. The service manager creates and owns the persistent state directory on behalf of the service user. [systemd service environment and state directories](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)

```ini
[Unit]
Description=Webingo Event Contacts
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=webingo
Group=webingo
WorkingDirectory=/opt/webingo
EnvironmentFile=/etc/webingo.env
ExecStart=/usr/bin/node /opt/webingo/server/index.mjs
Restart=on-failure
RestartSec=3
StateDirectory=webingo
StateDirectoryMode=0700
UMask=0077

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now webingo
sudo journalctl -u webingo -n 80 --no-pager
```

## 4. Configure the HTTPS proxy and staff access

The production app expects a staff access gateway that can verify the user's identity and return their E.164 phone. Connect Nginx to your existing staff authentication service. A successful gateway check should return a 2xx status and `X-Verified-Staff-Phone`. The app compares that identity with the phone entered at sign-in. The example assumes your gateway exposes a verification route at `127.0.0.1:9000/verify`. Replace it with the real route once available. Verify Nginx has the `http_auth_request_module` before using the example. [Nginx auth_request](https://nginx.org/en/docs/http/ngx_http_auth_request_module.html)

Inside the HTTPS server block, use the following locations. Store the shared proxy key in a protected Nginx include file and use the same value in `/etc/webingo.env`.

```nginx
location = /_verify_staff {
    internal;
    proxy_pass http://127.0.0.1:9000/verify;
    proxy_pass_request_body off;
    proxy_pass_request_headers off;
    proxy_set_header Content-Length "";
    proxy_set_header Cookie $http_cookie;
    proxy_set_header Authorization $http_authorization;
}

location / {
    auth_request /_verify_staff;
    auth_request_set $verified_phone $upstream_http_x_verified_staff_phone;
    proxy_set_header X-Webingo-Staff-Phone $verified_phone;
    include /etc/nginx/webingo-proxy-key.conf;

    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 8m;
    proxy_read_timeout 90s;
    proxy_pass http://127.0.0.1:3000;
}
```

The protected include contains `proxy_set_header X-Webingo-Proxy-Key "YOUR_SHARED_PROXY_KEY";` with the real value. Nginx overwrites both app identity headers. The body limit accommodates the app's 7 MB save request and the timeout allows for Gemini and media uploads. Validate the proxy with `sudo nginx -t` before reloading. [Nginx proxy settings](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) · [Nginx request size limit](https://nginx.org/en/docs/http/ngx_http_core_module.html#client_max_body_size)

## 5. Verify before using live data

- Run the staging business APIs through the [API contract](API_CONTRACT.md). Check profile eligibility, ownership boundaries, contact lookup and idempotent save.
- Open the HTTPS site on a real iPhone and Android phone. Test sign-in, both card sides, Gemini, voice playback, photo privacy, save and the attendee list.
- Send one 11za test follow-up to a consenting recipient and check both destination buttons.
- Back up the SQLite file using a SQLite-aware backup and retain the upstream database and ImageKit assets. The app uses the SQLite media index to find the private files.
