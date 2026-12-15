# Central Connect 0.1.0 · TrueNAS pilot

This first image runs a fictional week on a Linux amd64 host. It includes the CrossPointe dashboard, Central's read-only Player and Coach views and a JSON sample export. No UniFi collector, guest portal, Planning Center client, production publishing or credentials are in this image. The service has no sign-in, so keep the host binding on loopback. Leave guest Wi-Fi unchanged.

## Try the Mac copy first

In the release folder, open **Preview-Mac.command** with Node 24 or newer installed. Visit [Central Connect](http://127.0.0.1:43881/) on this Mac. Control+C stops it. The launcher uses the same bundled JavaScript and static files as the Linux image. It writes a private start counter under `~/Library/Application Support/CrossPointe Central Connect/preview`. It does not need a Docker engine or a NAS login.

1. At 20 minutes, expect 56 unique adults, 25 on multiple days and 93 person-days. The dashboard and Scoreboard use the same Sunday–Saturday Chicago dates.
2. Choose 45 minutes. Expect 41 unique adults. Open Scoreboard sample, switch to Coach Mode, then follow the return link.
3. Simulate a missing reading. Wednesday and weekly totals should be withheld. Friday's actual zero remains visible. Turn the switch off to download the sample report. These are demonstration values only.

## Test the container on an authorized Docker host

The release includes a local image archive. Verify the supplied SHA-256 checksums before copying it. Verify the image again after transfer. Use an existing private administrator transfer method. Keep the dataset recovery key separate from the application, image, and Compose files.

```sh
shasum -a 256 -c SHA256SUMS
docker image load --input central-connect-0.1.0-linux-amd64.tar
docker image inspect crosspointe/central-connect:0.1.0 --format '{{.Os}}/{{.Architecture}} {{.Config.User}}'
docker compose -p connect-smoke -f compose.local.yaml up --wait
curl --fail http://127.0.0.1:43881/healthz
docker compose -p connect-smoke -f compose.local.yaml down
```

Expect `linux/amd64 10001:10001`, a healthy service, and a simulation response. On Linux, `sha256sum -c SHA256SUMS` also works. The smoke configuration uses temporary memory storage. Stop any Mac preview on the same port first. Linux amd64 emulation is necessary to run the image on Apple Silicon.

## Planned installation on Gringotts

This step changes the NAS. Perform it only during an approved installation. The archive is private and has not been published to a registry. The Compose configuration will fail if the local tag or the exact host directory is missing.

1. Confirm the encrypted dataset is unlocked at `/mnt/Gringotts/central-connect` with root ownership and mode 0700. Verify the mount is the expected dataset before creating anything. Never mount the parent into this app. Confirm UID and GID 10001 are available for the dedicated service and are not assigned to another person. If they conflict, review the deployment identity first.
2. Create only a new, empty `simulation` directory beneath that mount. Its numeric owner and group must be 10001 and mode 0700. The following is for an authorized NAS administrator on the host. It refuses an existing path and does not modify parent permissions.

```sh
(
  set -eu
  parent=/mnt/Gringotts/central-connect
  test "$(findmnt -n -o SOURCE --mountpoint "$parent")" = Gringotts/central-connect
  test "$(stat -c '%u:%g:%a' "$parent")" = 0:0:700
  umask 077
  mkdir "$parent/simulation"
  chown 10001:10001 "$parent/simulation"
  stat -c '%u:%g:%a' "$parent/simulation"
)
```

3. Load the verified tar on the NAS Docker host using the image load command above. Use the actual path to the archive. Confirm the tag, architecture and user. Do not run the local smoke configuration as the persistent service.
4. In TrueNAS Apps, use Discover Apps and **Install via YAML**. Name the app `central-connect` and paste the release's `compose.yaml` alone. Save and verify it becomes healthy. The service runs without root or added capabilities. Its read-only filesystem has one writable host path at `/data`.
5. From the host, check `http://127.0.0.1:43881/healthz` and `/api/overview`. The latter should show `mode=simulation`, `storage=ready` and a positive `starts` count. Restart through Apps once and confirm the counter increased. Only that counter is persisted in `simulation.json`. A storage error must be investigated before continuing.
6. The host port is local to the NAS. For a Mac preview of that instance, use an already authorized SSH tunnel if available, e.g. `ssh -N -L 127.0.0.1:43882:127.0.0.1:43881 user@nas-host` with your own admin destination. Visit [the forwarded dashboard](http://127.0.0.1:43882/). No tunnel or SSH service is needed for the separate Mac copy. Do not expose the NAS management interface or change guest policies.

Stop via TrueNAS Apps to roll back. Keep host data and the encryption key. Before a real pilot, finish home testing, verify backups and restore, and implement authentication, enrollment and the separate approved aggregate sender. The app has no live mode switch.

## Rebuild from the Central worktree

Use repository dependencies and Node 24 or newer. Run from the repository root. The new temporary context contains only bundled assets and runtime code. The Dockerfile pins the Linux amd64 manifest of the official Node 24 Alpine image. Do not send the repository root to a Docker builder.

```sh
pnpm install --frozen-lockfile
folder=tools/central-connect/truenas
node --test "$folder"/service.test.mjs
work="$(mktemp -d)"
node "$folder"/build.mjs "$work/context"
docker buildx build --platform linux/amd64 --load -t crosspointe/central-connect:0.1.0 "$work/context"
docker image save --output "$work/central-connect-0.1.0-linux-amd64.tar" crosspointe/central-connect:0.1.0
```

If using an existing trusted worktree's installed dependencies, set `CONNECT_NODE_MODULES` to its root node_modules directory for the staging command. Use a new tag for changed builds. Retain the bundled licenses. The provided archive was assembled offline from the pinned base and reviewed app layer and validated with crane. The generated Dockerfile is the standard rebuild path. Independently rebuilt images can differ in metadata and digest.

[TrueNAS custom application documentation](https://www.truenas.com/docs/scale/25.10/scaleuireference/apps/installcustomappscreens/) · [Docker image load](https://docs.docker.com/reference/cli/docker/image/load/)
