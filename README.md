# Desearch Web Search for SilverBullet

Run **Desearch: Search Web** in a note to enter a query, review ranked web results and insert the links you select at the cursor.

## Build

Prerequisites for the commands below are macOS on Apple Silicon, Node.js 24.16.0, npm 11.13.0, `curl`, `unzip` and `openssl`. Run the commands from this repository.

```sh
node --version
npm --version
npm ci
./node_modules/.bin/plug-compile --version
npm run check
npm run build
shasum -a 256 LICENSE PLUG.md desearch.plug.js
```

The SilverBullet SDK and its `plug-compile` command are pinned to 3.0.0. The server used below is SilverBullet 3.0.1 at `1a4e3ad61b2ae696cdb33790a7282b5a30a5e63d`. `PLUG.md` and `desearch.plug.js` are the install files. Serve them from the same directory at an HTTPS URL that the SilverBullet server can reach.

## Start a local SilverBullet space

```sh
QA_DIR="$(mktemp -d "$PWD/../silverbullet-qa.XXXXXX")"
curl -fL https://github.com/silverbulletmd/silverbullet/releases/download/3.0.1/silverbullet-server-darwin-aarch64.zip -o "$QA_DIR/silverbullet-server-darwin-aarch64.zip"
printf '%s  %s\n' d89f24792bf7232e46d883a3a781561624d3fb3b67eb5c4c228b6d37db5cee65 "$QA_DIR/silverbullet-server-darwin-aarch64.zip" | shasum -a 256 -c
unzip -q "$QA_DIR/silverbullet-server-darwin-aarch64.zip" -d "$QA_DIR"
"$QA_DIR/silverbullet" version
QA_PASSWORD="$(openssl rand -hex 18)"
"$QA_DIR/silverbullet" setup "$QA_DIR/space" --admin "qa:$QA_PASSWORD" --space "Desearch QA"
SB_UPDATE_CHECK=0 "$QA_DIR/silverbullet" -L 127.0.0.1 -p 43811 "$QA_DIR/space"
```

Open `http://127.0.0.1:43811/` on the same computer and sign in as `qa` using the temporary local password in `QA_PASSWORD`.

## Install and run with fixtures

In another terminal, from the same repository, start the temporary fixture server. The fixture relay and mock provider run on loopback and require no Desearch account or key.

```sh
node qa/serve.mjs
```

1. Open the command palette in SilverBullet and run **Library: Install**. Enter `https://127.0.0.1:43812/PLUG.md`. The 3.0.1 library reader selects an `https:` install URI and its server proxy uses HTTP for loopback addresses. The temporary server uses that loopback path.
2. Open a new note at `http://127.0.0.1:43811/QA%20Note`, type `Private fixture note stays local.`, and leave the cursor at the end of the line.
3. Run **Desearch: Search Web**, submit `silverbullet guide`, select both results and choose **Insert links**. Expect ranks 1 and 3, including a link whose destination contains parentheses and two query parameters.
4. After at least one minute, run **Desearch: Search Web** again in the same note. Submit `desearch reference`, select only rank 3 and choose **Insert links**. Expect one HTTP link below the first two links.
5. Cancel the query prompt. Run the command with a blank query, then submit `qa empty`, `qa auth`, `qa rate`, `qa timeout`, `qa malformed` and `qa redirect` in separate searches. Check that each displays a message and leaves the note unchanged. For a result-picker cancellation, search `silverbullet guide`, select a result and choose **Cancel**.
6. Open a new note at `http://127.0.0.1:43811/QA%20Entity%20URLs`, search for `qa url entities`, select both results and choose **Insert links**. The note shows each title followed by an angle-bracketed URL. With the cursor inside each URL, run **Navigate: To This Page** (`Cmd+Enter` on macOS) and check the new tab's address. The two addresses should be `https://example.org/guide(a)?x=1&amp;y=2` and `https://example.org/reference/&copy;/appendix`.

To check handling of a synthetic credential, stop the fixture process with Ctrl+C and restart it with a disposable canary. Submit `qa auth` again. The mock includes the value in its error body so you can verify that the relay response, browser and local artifacts contain no copy of it.

```sh
DESEARCH_QA_CANARY="$(openssl rand -hex 24)" node qa/serve.mjs
```

## Configure the Desearch relay

Stop the fixture server with Ctrl+C. Load `DESEARCH_API_KEY` into the relay process environment through your secret manager. The relay listens on `127.0.0.1:43812` and uses one exact SilverBullet browser origin. Set the origin to match the address you open, including its port.

```sh
DESEARCH_SILVERBULLET_ORIGIN=http://127.0.0.1:43811 node relay.mjs
```

Run **Desearch: Search Web** on that local SilverBullet instance. The browser sends the query you submit to the relay, which sends it to the [Desearch Search API](https://www.desearch.ai/docs/api-reference/post-search). Desearch applies [usage-based billing](https://www.desearch.ai/docs/guide/introduction/pricing-and-billing).

The relay is for a trusted, single-user SilverBullet space on the same computer as the browser. Scripts at the allowed origin and local processes can reach it. Use a private loopback deployment and keep control of the space and its installed libraries. The relay sends only `query` to the fixed `POST https://api.desearch.ai/search` endpoint. It retains the key in its process environment, caps request and response sizes at 4 KiB and 256 KiB, limits concurrent requests to two, gives the provider eight seconds and rejects redirects. It writes no per-search logs. Result links use HTTP or HTTPS and are inserted only after you choose them.

For URLs containing text that resembles an HTML entity, the plug inserts the title followed by an explicit Markdown autolink. This keeps the destination literal when opening the link in SilverBullet or reading the note with a CommonMark parser.

## Uninstall

1. Run **Workbench: Libraries** in SilverBullet, open **Actions** beside the installed **Library/Desearch/Web Search/PLUG** entry, choose **Remove** and confirm.
2. Open the command palette and check that **Desearch: Search Web** is absent. The inserted links remain in the note.
3. Stop the relay or fixture server with Ctrl+C. Stop the temporary SilverBullet server with Ctrl+C when finished.
