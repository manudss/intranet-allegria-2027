/**
 * Schéma des listes de diffusion. Source unique du DDL : la migration l'applique, et les
 * tests le rejouent sur une base réelle en mémoire. Aucune donnée de référence ici.
 *
 * Les contraintes sont volontairement fermées : une liste hors de l'espace d'alias
 * `alegria-`, une politique ou une audience inconnue ne peuvent pas être enregistrées,
 * même si l'API oubliait de les valider.
 */
export const MAILING_LISTS_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS public.mailing_lists (
    id serial PRIMARY KEY,
    team_id integer NOT NULL,
    local_part varchar(48) NOT NULL,
    policy varchar(32) NOT NULL,
    audience varchar(32) NOT NULL,
    manager_team_id integer NOT NULL,
    include_managers_in_audience boolean NOT NULL DEFAULT true,
    weekly_digest_enabled boolean NOT NULL DEFAULT false,
    enabled boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "FK_mailing_lists_team" FOREIGN KEY (team_id)
      REFERENCES public.volunteer_teams(id) ON DELETE RESTRICT,
    CONSTRAINT "FK_mailing_lists_manager_team" FOREIGN KEY (manager_team_id)
      REFERENCES public.volunteer_teams(id) ON DELETE RESTRICT,
    CONSTRAINT "CHK_mailing_lists_local_part" CHECK (
      length(local_part) <= 48 AND local_part ~ '^alegria-[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT "CHK_mailing_lists_policy" CHECK (
      policy IN ('team-discussion', 'moderated-broadcast', 'copil-broadcast')),
    CONSTRAINT "CHK_mailing_lists_audience" CHECK (
      audience IN ('only-team', 'team-and-descendants', 'preparation-instance',
        'preparation-branch', 'operational-branch', 'all-volunteers'))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_mailing_lists_local_part"
    ON public.mailing_lists(local_part)`,
  `CREATE INDEX IF NOT EXISTS "IDX_mailing_lists_team" ON public.mailing_lists(team_id)`,
  `CREATE TABLE IF NOT EXISTS public.mailing_list_delivery_preferences (
    id serial PRIMARY KEY,
    list_id integer NOT NULL,
    volunteer_id integer NOT NULL,
    delivery varchar(32) NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "FK_mailing_list_preferences_list" FOREIGN KEY (list_id)
      REFERENCES public.mailing_lists(id) ON DELETE CASCADE,
    CONSTRAINT "FK_mailing_list_preferences_volunteer" FOREIGN KEY (volunteer_id)
      REFERENCES public.volunteers(id) ON DELETE CASCADE,
    CONSTRAINT "CHK_mailing_list_preferences_delivery" CHECK (
      delivery IN ('regular', 'plaintext_digests'))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_mailing_list_preferences"
    ON public.mailing_list_delivery_preferences(list_id, volunteer_id)`,
  `CREATE TABLE IF NOT EXISTS public.mailing_list_sync_state (
    list_id integer PRIMARY KEY,
    requested bigint NOT NULL DEFAULT 0,
    processed bigint NOT NULL DEFAULT 0,
    last_result varchar(16),
    last_error_code varchar(40),
    last_synced_at timestamptz,
    CONSTRAINT "FK_mailing_list_sync_state_list" FOREIGN KEY (list_id)
      REFERENCES public.mailing_lists(id) ON DELETE CASCADE,
    CONSTRAINT "CHK_mailing_list_sync_state_counters" CHECK (
      requested >= 0 AND processed >= 0 AND processed <= requested),
    CONSTRAINT "CHK_mailing_list_sync_state_result" CHECK (
      last_result IS NULL OR last_result IN ('created', 'updated', 'up-to-date', 'blocked', 'failed'))
  )`,
  `CREATE TABLE IF NOT EXISTS public.mailing_list_sync_runs (
    id serial PRIMARY KEY,
    mode varchar(16) NOT NULL,
    status varchar(16) NOT NULL DEFAULT 'pending',
    requested_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    lists_total integer NOT NULL DEFAULT 0,
    lists_done integer NOT NULL DEFAULT 0,
    error_code varchar(40),
    CONSTRAINT "CHK_mailing_list_sync_runs_mode" CHECK (mode IN ('sync', 'recreate')),
    CONSTRAINT "CHK_mailing_list_sync_runs_status" CHECK (
      status IN ('pending', 'running', 'done', 'failed'))
  )`,
];
