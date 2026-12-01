# MatchExec Kubernetes Deployment

MatchExec is deployed to Kubernetes via a Helm chart located at `helm/matchexec/`. One container image runs in two modes:

| | `mode: aio` (default) | `mode: split` |
|---|---|---|
| Pods | one Deployment, one PVC | four Deployments (`web`, `bot`, `scheduler`, `stats`) + a migration Job |
| Postgres | embedded Postgres 18 inside the pod (`MATCHEXEC_SERVICES=all`, no `DATABASE_URL`) | external (CloudNativePG, managed, ...): `database.url` or `database.existingSecret` |
| Storage | PVC at `/app/app_data` holds `postgres/` (PGDATA) and `backups/` | no PVC required (uploads live in Postgres); a backups PVC shared by `web` and `scheduler` (ReadWriteMany, on by default) |
| Strategy | `Recreate`, 1 replica | `web`: N replicas, `RollingUpdate`; `stats`: 1 replica by default, scalable, `RollingUpdate`; `bot`, `scheduler`: exactly 1 replica, `Recreate` |

There is no bundled Postgres sub-chart: bring your own database for `split`.

## Prerequisites

- Kubernetes 1.23+
- Helm 3+
- `split` only: a Postgres 16+ database (the chart is tested against 18) reachable from the cluster

## Quick Start

All-in-one (single pod, embedded Postgres):

```bash
helm install matchexec ./helm/matchexec \
  --set secret.DISCORD_BOT_TOKEN="your-token"
```

Split, with CloudNativePG (see [CloudNativePG](#cloudnativepg-example)):

```bash
helm install matchexec ./helm/matchexec \
  --set mode=split \
  --set database.existingSecret=matchexec-db-app \
  --set database.existingSecretKey=uri \
  --set secret.DISCORD_BOT_TOKEN="your-token"
```

## Configuration Reference

All options are set via `--set` flags or a custom `values.yaml` file.

### Mode and database

| Key | Default | Description |
|-----|---------|-------------|
| `mode` | `aio` | `aio` or `split` |
| `database.url` | `""` | split: connection URL, stored in a chart-managed Secret (created as a hook resource so the migration Job can read it) |
| `database.existingSecret` | `""` | split: existing Secret holding the URL (preferred) |
| `database.existingSecretKey` | `DATABASE_URL` | key inside `existingSecret` (CloudNativePG: `uri`) |
| `puid` / `pgid` | `1001` | user the app (and embedded Postgres in aio) runs as inside the container |

`split` fails to render without `database.url` or `database.existingSecret`.

There is no timezone setting: every pod runs with `TZ=UTC`, because MatchExec stores and schedules everything in UTC
(scheduler crons, reminders, match starts, auto-backups); the browser shows times in the viewer's local zone. A non-UTC
`timezone` or `env.TZ` fails the render.

### Components

| Key | Default | Description |
|-----|---------|-------------|
| `aio.persistence.*` | enabled, `5Gi` | PVC for PGDATA + backups. `existingClaim`, `storageClass`, `accessMode`, `size`, `keep` (`helm.sh/resource-policy: keep`) |
| `aio.postgres.sharedBuffers` / `maxConnections` | unset | `PG_SHARED_BUFFERS` / `PG_MAX_CONNECTIONS` |
| `aio.resources` | 200m/512Mi req | resources of the all-in-one pod |
| `web.replicas` | `2` | web replicas (stateless; the rate limiter is per replica) |
| `web.strategy` | `RollingUpdate` | `RollingUpdate` or `Recreate` |
| `bot.enabled`, `scheduler.enabled`, `stats.enabled` | `true` | disable a component (e.g. no Discord) |
| `stats.replicas` | `1` | stats processor replicas (see [Scaling the stats processor](#scaling-the-stats-processor)) |
| `stats.strategy` | `RollingUpdate` | `RollingUpdate` or `Recreate` |
| `bot.*`, `scheduler.*`, `stats.*`, `web.*`, `migrations.resources` | see values.yaml | `resources` per component. Bot and scheduler have no `replicas`: they are always 1 replica with `Recreate` (each holds a Postgres leader lock) |
| `migrations.job` | `true` | run migrations in a Helm `pre-install,pre-upgrade` hook Job (`MATCHEXEC_SERVICES=migrate`). `false`: the web pods migrate at start, the other services wait for the schema |
| `migrations.backoffLimit` / `activeDeadlineSeconds` | `3` / `1800` | Job retry / time limits |
| `migrations.skipPreUpgradeDump` | `true` | skip the migrator's pre-upgrade `pg_dump` (the Job disk is ephemeral; use your database's own backups) |
| `backups.persistence.*` | enabled, `ReadWriteMany`, `5Gi` | split: PVC at `/app/app_data/backups` (`MATCHEXEC_BACKUP_DIR` is set) mounted on the `web` pods (Settings > Backup/Restore: manual backups, listing, restore) and the `scheduler` (auto-backups). Several pods mount it, so it needs a ReadWriteMany storage class; `ReadWriteOnce` only works when they all run on one node, `ReadWriteOncePod` is refused. See [Backups volume (split)](#backups-volume-split) for clusters without ReadWriteMany storage. `existingClaim`, `storageClass`, `accessMode`, `size`, `keep` |

#### Backups volume (split)

In `split` mode the chart creates a backups PVC by default and mounts it at `/app/app_data/backups` on every `web` pod and
the `scheduler`, so Settings > Backup/Restore sees the scheduler's automatic backups and manual backups survive restarts.
Because several pods mount it at once it needs a **ReadWriteMany** storage class (NFS, CephFS, Longhorn RWX, EFS, Azure
Files, ...). Point `backups.persistence.storageClass` at one if it is not your default.

If your cluster has no RWX storage, the PVC stays `Pending` and so do the web and scheduler pods. Then either:

- single-node cluster: `backups.persistence.accessMode: ReadWriteOnce` (every pod lands on the one node), or
- disable it: `backups.persistence.enabled: false`. Each pod then writes backups to its own ephemeral disk: the UI cannot
  list the scheduler's auto-backups, manual backups are lost when the pod restarts, and a large dump can get the pod
  evicted (`ephemeral-storage` limit). Rely on your database's own backups instead (e.g. CloudNativePG's).

```yaml
backups:
  persistence:
    enabled: false
```

#### Scaling the stats processor

The stats processor reads scorecard screenshots with the configured AI provider and renders the stat images. One
replica handles one job per queue at a time, which is all most communities need. If scorecards queue up after busy match
nights, run more:

```yaml
stats:
  replicas: 3
```

Replicas share the queues safely (each job is claimed with `FOR UPDATE SKIP LOCKED`, so no job runs twice) and each
registers its own heartbeat for restore coordination. Every replica sends its own AI provider requests, so stay within
your provider's rate limits. `bot` and `scheduler` cannot be scaled.

The failed migration Job is kept (hook-delete-policy removes it only on success) so you can read its logs:
`kubectl logs job/<release>-matchexec-migrate`. A failing migration stops `helm upgrade` before any Deployment is touched.

### Root and security contexts

The image's init system (s6-overlay) must start as **root**: it creates/chowns `/app/app_data` (so an empty PVC just works, no `init-permissions` container and no `fsGroup` needed), initialises embedded Postgres, and then runs every process as the unprivileged user `PUID:PGID` (`abc`, default `1001`). Consequently:

- do **not** set `runAsNonRoot`, `runAsUser` or `readOnlyRootFilesystem` (`podSecurityContext` / `securityContext` default to `{}`),
- namespaces enforcing the Pod Security `restricted` profile will reject the pods; use `baseline` (or an exemption) for the namespace,
- the application and Postgres processes themselves never run as root.

### Image

| Key | Default | Description |
|-----|---------|-------------|
| `image.repository` | `ghcr.io/slamanna212/matchexec` | Container image repository |
| `image.tag` | `v` + Chart `appVersion` | Image tag (release tags are `vX.Y.Z`) |
| `image.pullPolicy` | `IfNotPresent` | Image pull policy |
| `imagePullSecrets` | `[]` | Pull secrets for private registries |

### Naming

| Key | Default | Description |
|-----|---------|-------------|
| `nameOverride` | `""` | Override the chart name |
| `fullnameOverride` | `""` | Override the full release name |

### Secrets & Environment Variables

MatchExec requires at minimum a `DISCORD_BOT_TOKEN`. Provide secrets one of two ways:

**Option A — Inline (chart-managed Secret):**
```yaml
secret:
  DISCORD_BOT_TOKEN: "your-token-here"
```

**Option B — Existing Secret (recommended for production):**
```yaml
existingSecret: "my-matchexec-secret"
```
The referenced Secret must exist before installing the chart (e.g. created via Sealed Secrets or External Secrets Operator). All keys in the Secret are mounted as environment variables.

> `existingSecret` takes precedence — `secret` is ignored when it is set.

Pods are restarted automatically when `secret.*` or `database.url` change (`checksum/*` pod annotations). Secrets managed
outside the chart (`existingSecret`, `database.existingSecret`) are not tracked: after changing one, run
`kubectl rollout restart deployment -l app.kubernetes.io/instance=<release>`.

**Non-sensitive config** can be passed via `env`:
```yaml
env:
  SOME_CONFIG_VALUE: "foo"
```

### Logging

| Key | Default | Description |
|-----|---------|-------------|
| `logging.json` | `true` | Enable JSON structured logging (recommended for log aggregators like Loki) |

### Service

| Key | Default | Description |
|-----|---------|-------------|
| `service.type` | `ClusterIP` | Kubernetes Service type |
| `service.port` | `80` | Service port (forwards to container port 3000) |

### Ingress

| Key | Default | Description |
|-----|---------|-------------|
| `ingress.enabled` | `false` | Enable Ingress |
| `ingress.className` | `""` | Ingress class (e.g. `nginx`, `traefik`) |
| `ingress.annotations` | `{}` | Ingress annotations |
| `ingress.hosts` | `[]` | Host rules |
| `ingress.tls` | `[]` | TLS configuration |

With `ingress.enabled: true` the chart sets `TRUST_PROXY=true`, so the web pods read the client address from the ingress
controller's `X-Forwarded-For` (login rate limiting) and accept its `X-Forwarded-Host` (cross-site request check). Override
it with `env.TRUST_PROXY` (for example `"2"` when a load balancer sits in front of the ingress controller, or `"false"`).

**Request body size:** the app accepts up to 2 MB for JSON, 5 MB event images, 10 MB scorecard screenshots and 100 MB
backup restores (`MATCHEXEC_RESTORE_MAX_MB`), each plus about 2 MB of multipart overhead. Many ingress controllers default to less (ingress-nginx:
1 MB), which answers `413 Request Entity Too Large`. Raise the limit on the Ingress:

```yaml
ingress:
  annotations:
    nginx.ingress.kubernetes.io/proxy-body-size: "110m"   # ingress-nginx
    # Traefik: attach a Buffering middleware with maxRequestBodyBytes: 115343360
```

Example with cert-manager:
```yaml
ingress:
  enabled: true
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt-prod
  hosts:
    - host: matchexec.example.com
      paths:
        - path: /
          pathType: Prefix
  tls:
    - secretName: matchexec-tls
      hosts:
        - matchexec.example.com
```

### Metrics & Monitoring

**Prometheus (requires `kube-prometheus-stack` or similar):**

| Key | Default | Description |
|-----|---------|-------------|
| `metrics.serviceMonitor.enabled` | `false` | Create a ServiceMonitor |
| `metrics.serviceMonitor.interval` | `30s` | Scrape interval |
| `metrics.serviceMonitor.scrapeTimeout` | `10s` | Scrape timeout |
| `metrics.serviceMonitor.labels` | `{}` | Labels to match your Prometheus selector |
| `metrics.serviceMonitor.authorization.enabled` | `false` | Scrape with `Authorization: Bearer <METRICS_TOKEN>` (needed when `ADMIN_PASSWORD` is set) |
| `metrics.serviceMonitor.authorization.secretName` | app Secret | Secret holding the token (default: `existingSecret` or the chart-managed Secret) |
| `metrics.serviceMonitor.authorization.key` | `METRICS_TOKEN` | Key inside that Secret |

```yaml
metrics:
  serviceMonitor:
    enabled: true
    labels:
      release: kube-prometheus-stack
```

With `ADMIN_PASSWORD` set, `/api/metrics` needs a session like the rest of the API, so Prometheus would get `401`. Set
`METRICS_TOKEN` (any long random string) in the app Secret: the web pods read it, and the ServiceMonitor sends it from the
same Secret. The token unlocks `GET /api/metrics` only.

```yaml
secret:
  ADMIN_PASSWORD: "..."
  METRICS_TOKEN: "a-long-random-string"
metrics:
  serviceMonitor:
    enabled: true
    authorization:
      enabled: true
```

**Grafana dashboard:**

| Key | Default | Description |
|-----|---------|-------------|
| `metrics.grafana.dashboardConfigMap` | `false` | Create a ConfigMap with the dashboard JSON |
| `metrics.grafana.labels` | `{grafana_dashboard: "1"}` | Labels for Grafana sidecar auto-discovery |

```yaml
metrics:
  grafana:
    dashboardConfigMap: true
```

### Scheduling

| Key | Default | Description |
|-----|---------|-------------|
| `nodeSelector` | `{}` | Node selector (all pods) |
| `tolerations` | `[]` | Tolerations |
| `affinity` | `{}` | Affinity rules |
| `podAnnotations` | `{}` | Pod annotations |
| `terminationGracePeriodSeconds` | `30` | split pods (aio: `aio.terminationGracePeriodSeconds`, 60) |

### Health probes

| Probe | aio | split `web` | `bot` / `scheduler` / `stats` |
|---|---|---|---|
| startup + liveness | exec `/etc/matchexec/probe-live` | exec `/etc/matchexec/probe-live` | exec `pgrep -f dist/<process>.js` |
| readiness | `GET /api/health/live` | `GET /api/health` | none (no Service) |

`probe-live` passes while the container's own migration step is running (embedded Postgres initdb, migrations, a
first-boot SQLite import of any length), then asks `GET /api/health/live`. That endpoint never touches the database and
answers 200 in degraded mode, so a database hiccup or a failed migration never gets the container restarted. In aio the
pod stays Ready in degraded mode, so the loading screen can show the migration error; fix the cause and delete the pod to
retry. In split, readiness uses `/api/health` (database connectivity) so traffic moves away from a web pod that lost the
database. Timings are under `probes.*`; `probes.startup` (default 5 minutes) only counts once the migration step is done.

## CloudNativePG example

```yaml
apiVersion: postgresql.cnpg.io/v1
kind: Cluster
metadata:
  name: matchexec-db
spec:
  instances: 2
  imageName: ghcr.io/cloudnative-pg/postgresql:18
  storage:
    size: 10Gi
  bootstrap:
    initdb:
      database: matchexec
      owner: matchexec
  backup:
    retentionPolicy: 30d
    # barmanObjectStore: ...   (recommended: the app's own pg_dump backups are in addition to this)
```

CloudNativePG creates the Secret `matchexec-db-app` with keys `uri`, `host`, `port`, `dbname`, `user`, `password`, `jdbc-uri`, ... Its `uri` points at the read-write service (`matchexec-db-rw`), so use it directly:

```yaml
mode: split
database:
  existingSecret: matchexec-db-app
  existingSecretKey: uri
```

The Secret must be in the release's namespace. With another operator or a managed database, create a Secret yourself (`kubectl create secret generic matchexec-db --from-literal=DATABASE_URL='postgres://user:pass@host:5432/matchexec?sslmode=require'`) and set `database.existingSecret: matchexec-db`. Do not point MatchExec at a pooler in transaction mode that rejects advisory locks and session state; use a session-mode pooler or the direct service. The application role needs to own (or create objects in) the `public` schema and the `control` schema it creates.

## Upgrading

```bash
helm upgrade matchexec ./helm/matchexec --reuse-values --set image.tag=v0.9.0
```

- `aio` (`Recreate`): brief downtime while the old pod stops (Postgres gets a fast, clean shutdown) and the new one migrates.
- `split`: the migration Job runs first; web and stats roll with zero unavailable, bot/scheduler restart (`Recreate`).
- A Postgres **major** change of the embedded database (aio) is refused by the container with instructions; see [`docs/postgres-major-upgrade.md`](../docs/postgres-major-upgrade.md).

## Migrating from the SQLite chart (v0.8.x and earlier)

The old chart ran one pod with SQLite on a PVC `<release>-matchexec-data` (file `app_data/data/matchexec.db`). The Deployment selector labels changed, and selectors are immutable, so `helm upgrade` from the old chart will fail: uninstall and install again, keeping the old PVC. **Take a copy first** (the importer never modifies the source, but be safe): `kubectl exec deploy/<old> -- cp /app/app_data/data/matchexec.db /app/app_data/matchexec.db.bak`.

1. Protect the data and stop the app:
   ```bash
   kubectl annotate pvc <release>-matchexec-data helm.sh/resource-policy=keep
   kubectl scale deploy <release>-matchexec --replicas=0
   helm uninstall <release>        # the annotated PVC is kept
   ```

**Option A, aio (simplest).** Reuse the old PVC; the all-in-one pod imports automatically on first boot:

   ```bash
   helm install matchexec ./helm/matchexec \
     --set mode=aio --set aio.persistence.existingClaim=<release>-matchexec-data \
     --set secret.DISCORD_BOT_TOKEN=...
   ```
   On first start the pod sees `app_data/data/matchexec.db`, runs initdb in `app_data/postgres`, imports the SQLite database (and uploads from `public/uploads`, if you still mount them) in one transaction and renames the file to `matchexec.db.migrated-<timestamp>`, leaving a safety copy in `app_data/backups/`. Watch the progress in the pod log or the loading screen. If the import fails the database stays untouched and the pod reports the reason (`/api/db-status`); fix the cause (or set `MATCHEXEC_IMPORT_ALLOW_LOSSY=true` via `env` to accept the reported repairs) and restart.

**Option B, split.** Import once into your external Postgres with a one-off Job that mounts the old PVC read-only, then install `split`:

   ```yaml
   apiVersion: batch/v1
   kind: Job
   metadata:
     name: matchexec-sqlite-import
   spec:
     backoffLimit: 0
     template:
       spec:
         restartPolicy: Never
         containers:
           - name: import
             image: ghcr.io/slamanna212/matchexec:v0.9.0   # same tag you will install
             # bypass the s6 entrypoint, run the importer directly
             command: ["node", "dist/import-sqlite.js", "--from", "/old/data/matchexec.db", "--database-url", "$(DATABASE_URL)", "--no-rename", "--backup-dir", "/tmp/backups"]
             env:
               - name: DATABASE_URL
                 valueFrom: { secretKeyRef: { name: matchexec-db-app, key: uri } }
             volumeMounts:
               - { name: old, mountPath: /old, readOnly: true }
         volumes:
           - name: old
             persistentVolumeClaim: { claimName: <release>-matchexec-data, readOnly: true }
   ```
   The importer applies the Drizzle migrations to the target itself (a brand-new empty database is fine), imports in a single transaction, and refuses to touch a database that already has data. `--no-rename` is needed because the old PVC is mounted read-only. If your upload files (`public/uploads`) were persisted on a volume, mount it and add `--uploads-dir <path>` so they are imported into the `blobs` table. Run `node dist/import-sqlite.js --help` for all options (`--allow-lossy` accepts the reported repairs).

   Then `helm install matchexec ./helm/matchexec --set mode=split --set database.existingSecret=matchexec-db-app --set database.existingSecretKey=uri ...`. Delete the old PVC once you are satisfied.

## Uninstalling

```bash
helm uninstall matchexec
```

> PVCs created with `keep: true` and the PVC of a database you manage elsewhere are **not** deleted by Helm. Otherwise remove them manually:
> `kubectl delete pvc matchexec-matchexec-data matchexec-matchexec-backups`
