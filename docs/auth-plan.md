# Accounts, roles and Discord login (Better Auth)

Goal: everyone involved in MatchExec signs in as themselves: the owner, admins, organizers, event staff, casters,
captains and players. Each person sees and can do what their role allows. The first sign-in method is Discord; more
providers can come later. The "Space Man" placeholder in the sidebar (`src/components/navigation.tsx`) becomes the
signed-in user.

This replaces the shared `ADMIN_PASSWORD` gate (`src/server/middleware/auth.ts`), which has no notion of who is signed in.

## 1. Decisions so far

| Topic | Decision |
|---|---|
| Anonymous access | None. Every page and API call needs a session (except today's public paths, health, the login page and the welcome flow). |
| Who may sign in | An allowlist, not "any Discord user": the owner, people granted a global role, people on any event staff list, people mapped through a Discord role, and **anyone who is (or ever was) on a match, tournament or series**. Signups still start in Discord, so taking part is what grants access. |
| Losing access | Never, once someone has been involved. Admins can ban by hand. |
| First admin | The welcome flow: the first person to sign in with Discord claims **Owner**. `ADMIN_PASSWORD` stays as a break-glass local login. |
| Global roles | Owner, Admin, Organizer (and plain members, the default). |
| Scoped roles | Event Admin, Staff, Caster on a series, tournament or match. Series roles **inherit downward** to its tournaments and matches; tournament roles to its matches. |
| Derived roles | Captain and Player come from the existing participant tables, not grants. |
| How scoped roles are given | Assigned by hand (search **any guild member**, even before their first sign-in) and Discord role mapping. |
| Discord role sync | Both: the bot listens for member role changes live, and every sign-in re-checks as a fallback. |
| What players can do | See the events they are part of, sign up / withdraw on the web, submit scorecards, cast the winner vote on the web. |

## 2. Identity (Better Auth)

- **Library**: `better-auth` (1.7.x) with the Drizzle adapter on our Postgres pool, mounted in Hono at `/api/auth/*`,
  plus `better-auth/react` on the client. The release-age rule in `pnpm-workspace.yaml` applies as usual.
- **Tables** in a new `lib/db/schema/auth.ts`, renamed and snake_cased through Better Auth's `modelName` / `fields`
  mapping so they match our conventions: `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`.
  `auth_users` gets a unique `discord_user_id` column (copied from the Discord account at sign-in). It is the join key
  to `match_participants`, `tournament_participants`, `tournament_team_members`, `series_entrant_members` and the stats
  tables, all of which already store `discord_user_id`.
- **Discord OAuth scopes**: `identify` only. Guild membership and roles are read with the bot token we already have
  (REST `GET /guilds/{guild}/members/{user}`), so users are not asked for the `guilds` scope. Better Auth expects an
  email address: either ask for `email` as well, or map a placeholder (`<discord id>@users.discord.invalid`). Decide in
  the spike (Phase 0).
- **Sessions** are database sessions, so we can list devices, revoke one, "sign out everywhere" (replaces the
  `auth_session_epoch` bump) and kill sessions on a ban. Better Auth's short cookie cache keeps lookups cheap.
- **Config**:
  - The Discord OAuth **client secret** is a new field next to `bot_token` / `application_id` in `discord_settings`,
    set in the welcome flow and in Settings > Discord.
  - The **public base URL** (OAuth redirect `https://<host>/api/auth/callback/discord`) comes from a new setting,
    with `BETTER_AUTH_URL` / `PUBLIC_URL` as an env override (the Helm chart sets it from the Ingress host).
  - The **signing secret** is `AUTH_SECRET` if set. Otherwise it is generated once and stored outside `public`
    (for example `control`), so it never travels in backups.
- **Backups**: the auth tables are part of `public` and get backed up, but session rows are left out
  (`--exclude-table-data=auth_sessions,auth_verifications`). A restore keeps users and grants and everyone signs in again.
- **SQLite importer**: legacy databases have no users, so the new tables start empty. `mappings.ts` and its fixture
  tests need to know these tables have no source.
- **Internal callers are unchanged**: `x-internal-token` (bot, scheduler) resolves to a `system` principal with every
  permission, and `METRICS_TOKEN` still only unlocks `/api/metrics`.

## 3. Who may sign in

Better Auth's `databaseHooks` (user/session create) call `canSignIn(discordId)`, which is true when any of these hold
and the person is not banned:

1. They are the Owner, or have a global role grant.
2. They have any `event_roles` row (assigned by hand or through a Discord role mapping).
3. Their Discord ID appears in any participant or roster table (past or present).
4. They currently hold a Discord role that has a mapping (checked live at sign-in).

Otherwise the login page explains that they need to sign up for an event in Discord first, or ask an admin.

## 4. Roles and permissions

### Schema

Grants are keyed by **Discord user ID**, not by `auth_users.id`, so a role can be given to someone before their
first sign-in.

| Table | Columns |
|---|---|
| `role_grants` | `discord_user_id` (PK), `role` (`owner|admin|organizer`), `source` (`manual|discord_role|welcome`), `granted_by`, timestamps. Partial unique index guarantees one `owner`. |
| `event_roles` | `id`, `discord_user_id`, `role` (`admin|staff|caster`), exactly one of `series_id` / `tournament_id` / `match_id` (real FKs with `ON DELETE CASCADE`, CHECK that exactly one is set), `source`, `granted_by`, timestamps. Unique (scope, user, role); index on `discord_user_id`. |
| `discord_role_mappings` | `id`, `discord_role_id`, target: a global role, or a scoped role plus one of `series_id` / `tournament_id`. |
| `user_bans` (or a column on `role_grants`) | `discord_user_id`, reason, `banned_by`, timestamp. |

Captain and Player are **derived** at request time from the existing tables (`tournament_team_members.is_captain`,
`series_entrant_members.role = 'captain'`, match commanders, participant rows). Nothing new is stored for them.

### Permission engine

`src/lib/auth/permissions.ts`:

- `getPrincipal(c)` builds `{ kind: 'user' | 'system', userId, discordId, globalRole }` once per request.
- `can(executor, principal, action, resource)` resolves a resource up its chain
  (match -> tournament via `tournament_matches` -> series via `series_events`) and combines global role, scoped
  grants at any level of the chain, and derived captain/player status. Results are memoised per request.
- `visibleMatchIds` / `visibleTournamentIds` / `visibleSeriesIds(principal)` return subqueries that list endpoints
  filter on. Organizers and above skip the filter.

### Draft permission matrix

| Action | Owner | Admin | Organizer | Event Admin | Staff | Caster | Captain | Player |
|---|---|---|---|---|---|---|---|---|
| App settings, Discord config, backups/restore | ✓ | ✓ (not owner transfer) | | | | | | |
| Manage users, global roles, role mappings, bans | ✓ | ✓ (cannot touch owner/admins) | | | | | | |
| Create match / tournament / series | ✓ | ✓ | ✓ | | | | | |
| See all events | ✓ | ✓ | ✓ | | | | | |
| See an event (and its children) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | own | own |
| Edit event config, generators, delete | ✓ | ✓ | ✓ | ✓ | | | | |
| Add / remove event staff | ✓ | ✓ | ✓ | ✓ | | | | |
| Transitions (start, assign, complete), check-in | ✓ | ✓ | ✓ | ✓ | ✓ | | | |
| Manage entrants / rosters | ✓ | ✓ | ✓ | ✓ | ✓ | | own team | |
| Report / correct scores | ✓ | ✓ | ✓ | ✓ | ✓ | | own match | |
| Map codes, staff notes | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | own match | own match |
| Sign up / withdraw, winner vote, submit scorecard | | | | | | | ✓ | ✓ |

"Own" means events the person is on. A captain's score report could go through the same confirm step as the winner
vote (open question 4).

### Enforcing it on every route

There are about 170 handlers in `src/server/routes/`. Each route gets a policy middleware
(`requirePermission('match.edit', matchFromParam)`, `requireRole('admin')`, `authenticatedOnly`). A guard test, in
the spirit of `design-system.test.ts`, walks the Hono route table and fails for any route without a declared policy,
so a new endpoint cannot ship unguarded.

Polled endpoints answer differently per user now, so their ETags must include a principal key (global role +
visibility hash), and responses get `Cache-Control: private` / `Vary: Cookie`.

## 5. Discord role mapping

- **Settings > Users & Roles > Discord roles**: map a guild role (picked from the bot's role list) to Organizer/Admin,
  or to Event Admin / Staff / Caster on a series or tournament. Owner can never come from a mapping.
- **Live**: the bot already has the `GuildMembers` intent. On `guildMemberUpdate` / `guildMemberRemove` it rewrites
  that member's `source = 'discord_role'` rows in `role_grants` / `event_roles`. Losing a mapped role removes those
  grants but not access earned by playing.
- **Fallback**: every sign-in (and a periodic refresh while a session lives, for example hourly) re-reads the member's
  roles over REST with the bot token and resyncs. This covers the bot being offline.
- **Back-fill**: saving a mapping enqueues a bot job that resyncs every member who holds the role.

## 6. UI

- **Sidebar user card**: replaces "Space Man" with the Discord avatar, display name and a role badge. Its menu has
  My profile, My events, Sign out and Sign out everywhere. The collapsed sidebar shows the avatar with a tooltip.
- **Login page**: a "Sign in with Discord" button. The break-glass password form sits behind a "Local admin login"
  link (only shown when `ADMIN_PASSWORD` is set).
- **`/me`**: upcoming matches, events and history, stats and pending actions (winner votes, scorecards to submit).
- **Hiding by role**: a `<Can action resource>` component and a `usePermissions()` hook hide controls the user cannot
  use, and the nav hides sections (Settings is admin only; Create buttons are organizer+). The server stays the
  source of truth; hiding is only cosmetic.
- **Event pages**: a **Staff** tab on series / tournament / match pages lists inherited and direct staff and adds
  people by searching guild members (bot member search).
- **Settings > Users & Roles**: users (last seen, roles, sessions, ban), global grants, Discord role mappings, and
  **View as** (Better Auth impersonation, admin only, audited) to check what a player or staff member sees.
- **Welcome flow**: Discord setup (bot token, application id, **client secret**, public URL) -> **Sign in with Discord
  to claim ownership** -> channels.

## 7. Audit and the activity feed

A new `audit_log` table (actor, action, resource, before/after summary) records role changes, bans, impersonation,
score corrections and deletions, which matters at large events. `activity_feed` gets an `actor_discord_user_id`, so
the feed can say who did something.

## 8. Upgrade path for existing installs

- **`ADMIN_PASSWORD` set**: the password keeps working and signs in as a built-in **Local Admin** (Admin rights, not
  Owner). A banner asks an admin to configure Discord OAuth and claim ownership.
- **No auth today (open install)**: open question 1.
- **Owner claim protection**: on a reachable fresh install, whoever signs in first would become owner. Claiming needs
  a one-time **setup code** printed to the container log at boot (like Grafana / Jupyter), unless claimed through the
  break-glass password.

## 9. Phases

0. **Spike**: Better Auth with Hono, the Drizzle adapter, PGlite tests, the snake_case model mapping, the Vite dev
   proxy, the CSRF guard and CSP with the OAuth redirect, the email requirement, and a test helper that creates
   sessions without Discord.
1. **Identity**: auth schema and migration, Discord sign-in, sessions, owner claim in the welcome flow (setup code),
   break-glass password as Local Admin, sidebar user card, sign-out-everywhere on sessions. Sign-in is limited to
   Owner/Admin, so this phase alone replaces `ADMIN_PASSWORD`.
2. **Permission engine**: `role_grants`, `getPrincipal` / `can`, per-route policies and the route-coverage guard test,
   Organizer role, Settings > Users & Roles (global grants, bans, sessions), grant before first sign-in.
3. **Players**: participant sign-in, visibility filters on lists and details, per-user ETags, `/me`, web signup /
   withdraw, scorecard submit, web winner vote.
4. **Event staff**: `event_roles` with inheritance, Staff tab with guild member search, Caster view, captain rights.
5. **Discord role mapping**: mappings UI, sign-in check, bot live sync and back-fill.
6. **Audit and polish**: `audit_log`, feed actors, View as, permission checks on bot slash commands and buttons that
   change state.
- **Later**: more providers (Twitch, Google, passkeys) through Better Auth account linking. A non-Discord account
  only maps to participants once it is linked to a Discord account, since `discord_user_id` stays the join key.

## 10. Open questions

1. **Installs that run without auth today**: after the upgrade, keep them open (with a "claim ownership" banner)
   until an owner is claimed, or require the claim right away? Recommendation: stay open until claimed, so nobody is
   locked out mid-season.
2. **Signing up for other events**: players only see their own events, but should be able to discover new ones.
   Proposal: events that are taking signups (`gather` matches/tournaments, `registration` series) appear to every
   signed-in user in an **Open for signup** list as a limited card (name, game, date, slots), with Sign up. Once
   signed up they get the full view. A per-event "list for web signup" switch (default on) could hide private events.
3. **Can a player see the rest of their event?** Assumed yes: the full bracket, standings and opposing rosters of a
   tournament or series they are in. Matches outside their own in that tournament as read-only?
4. **Captain score reports**: apply directly, or need the opposing captain (or staff) to confirm?
5. **Other roles**: anything else at your large events (for example a check-in desk that only checks people in, or a
   referee per match rather than per event)? The engine supports more scoped roles; the question is whether you
   need them on day one.
6. **Multiple guilds**: `discord_settings` is unique per guild, but the UI assumes one. Is one guild per install
   still the assumption?
7. **Email**: request the Discord `email` scope (lets us notify later) or keep `identify` only with a placeholder
   address?
