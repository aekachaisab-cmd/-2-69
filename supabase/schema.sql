create extension if not exists pgcrypto;

create table if not exists public.students (
  student_id text primary key,
  full_name text not null,
  branch text not null default '',
  level text not null default '',
  room text not null default '',
  student_number text not null default '',
  class_name text not null default '',
  card_uid text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.students add column if not exists branch text not null default '';
alter table public.students add column if not exists level text not null default '';
alter table public.students add column if not exists room text not null default '';
alter table public.students add column if not exists student_number text not null default '';

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  hours numeric(6,2) not null default 0 check (hours >= 0),
  category text not null default 'unassigned',
  created_at timestamptz not null default now()
);

alter table public.activities add column if not exists category text not null default 'unassigned';
alter table public.activities drop constraint if exists activities_category_check;
alter table public.activities add constraint activities_category_check
  check (category in ('unassigned', 'organization', 'vocational'));

create table if not exists public.holidays (
  holiday_date date primary key,
  label text not null
);

create table if not exists public.app_settings (
  id integer primary key default 1 check (id = 1),
  period_start date not null default date_trunc('year', current_date)::date,
  period_end date not null default (date_trunc('year', current_date) + interval '1 year - 1 day')::date,
  cutoff_time time not null default '08:30',
  dismissal_time time not null default '16:00',
  weekdays integer[] not null default array[1,2,3,4,5],
  require_days boolean not null default false,
  min_days integer not null default 0 check (min_days >= 0),
  require_hours boolean not null default false,
  min_hours numeric(8,2) not null default 0 check (min_hours >= 0),
  require_activities boolean not null default false,
  min_activities integer not null default 0 check (min_activities >= 0),
  require_percent boolean not null default true,
  min_percent numeric(5,2) not null default 80 check (min_percent between 0 and 100),
  updated_at timestamptz not null default now()
);

alter table public.app_settings add column if not exists dismissal_time time not null default '16:00';

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.scans (
  id uuid primary key default gen_random_uuid(),
  student_id text not null references public.students(student_id) on update cascade on delete restrict,
  activity_id uuid references public.activities(id) on update cascade on delete restrict,
  scan_date date not null,
  scanned_at timestamptz not null default now(),
  scan_type text not null default 'arrival',
  status text not null check (status in ('normal','late','early'))
);

alter table public.scans
  add column if not exists scanned_at_th timestamp without time zone
  generated always as (scanned_at at time zone 'Asia/Bangkok') stored;
comment on column public.scans.scanned_at_th is
  'เวลาไทย (Asia/Bangkok) คำนวณจาก scanned_at อัตโนมัติ';

alter table public.scans add column if not exists scan_type text not null default 'arrival';
alter table public.scans drop constraint if exists scans_status_check;
alter table public.scans add constraint scans_status_check
  check (status in ('normal','late','early'));
alter table public.scans drop constraint if exists scans_scan_type_check;
alter table public.scans add constraint scans_scan_type_check
  check (scan_type in ('arrival','departure'));

drop index if exists public.scans_one_per_student_day_activity;
create unique index if not exists scans_one_per_student_day_activity_type
  on public.scans (student_id, scan_date, (coalesce(activity_id, '00000000-0000-0000-0000-000000000000'::uuid)), scan_type);

create index if not exists scans_scan_date_idx on public.scans (scan_date desc);
create index if not exists scans_student_date_idx on public.scans (student_id, scan_date desc);

create or replace view public.student_activity_metrics
with (security_invoker = true) as
with period_scans as (
  select s.*
  from public.scans s
  cross join public.app_settings cfg
  where cfg.id = 1
    and s.scan_type = 'arrival'
    and s.scan_date between cfg.period_start and cfg.period_end
    and extract(dow from s.scan_date)::integer = any(cfg.weekdays)
    and not exists (
      select 1
      from public.holidays h
      where h.holiday_date = s.scan_date
    )
),
attendance as (
  select
    student_id,
    count(distinct scan_date)::integer as attendance_days,
    count(distinct scan_date) filter (where status = 'normal')::integer as normal_days,
    count(distinct scan_date) filter (where status = 'late')::integer as late_days,
    count(distinct activity_id) filter (where activity_id is not null)::integer as activity_count
  from period_scans
  group by student_id
),
activity_hours as (
  select
    student_id,
    coalesce(sum(hours), 0)::numeric(8,2) as total_hours,
    coalesce(sum(hours) filter (where category = 'organization'), 0)::numeric(8,2) as organization_hours,
    coalesce(sum(hours) filter (where category = 'vocational'), 0)::numeric(8,2) as vocational_hours
  from (
    select distinct ps.student_id, a.id, a.hours, a.category
    from period_scans ps
    join public.activities a on a.id = ps.activity_id
  ) attended_activities
  group by student_id
),
lineup_attendance as (
  select
    student_id,
    count(distinct scan_date)::integer as lineup_days,
    count(distinct scan_date) filter (where status = 'normal')::integer as lineup_normal_days
  from period_scans
  where activity_id is null
  group by student_id
)
select
  st.student_id,
  coalesce(attendance.attendance_days, 0)::integer as attendance_days,
  coalesce(attendance.normal_days, 0)::integer as normal_days,
  coalesce(attendance.late_days, 0)::integer as late_days,
  coalesce(attendance.activity_count, 0)::integer as activity_count,
  coalesce(activity_hours.total_hours, 0)::numeric(8,2) as total_hours,
  coalesce(lineup_attendance.lineup_days, 0)::integer as lineup_days,
  coalesce(lineup_attendance.lineup_normal_days, 0)::integer as lineup_normal_days,
  coalesce(activity_hours.organization_hours, 0)::numeric(8,2) as organization_hours,
  coalesce(activity_hours.vocational_hours, 0)::numeric(8,2) as vocational_hours
from public.students st
left join attendance on attendance.student_id = st.student_id
left join activity_hours on activity_hours.student_id = st.student_id
left join lineup_attendance on lineup_attendance.student_id = st.student_id;

grant select on public.student_activity_metrics to authenticated;

alter table public.students enable row level security;
alter table public.activities enable row level security;
alter table public.holidays enable row level security;
alter table public.app_settings enable row level security;
alter table public.scans enable row level security;

drop policy if exists "Authenticated admins manage students" on public.students;
create policy "Authenticated admins manage students" on public.students
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated admins manage activities" on public.activities;
create policy "Authenticated admins manage activities" on public.activities
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated admins manage holidays" on public.holidays;
create policy "Authenticated admins manage holidays" on public.holidays
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated admins manage settings" on public.app_settings;
create policy "Authenticated admins manage settings" on public.app_settings
  for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated admins manage scans" on public.scans;
create policy "Authenticated admins manage scans" on public.scans
  for all to authenticated using (true) with check (true);

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.students, public.activities, public.holidays, public.app_settings, public.scans to authenticated;
