alter table public.scans
  add column if not exists scanned_at_th timestamp without time zone
  generated always as (scanned_at at time zone 'Asia/Bangkok') stored;

comment on column public.scans.scanned_at_th is
  'เวลาไทย (Asia/Bangkok) คำนวณจาก scanned_at อัตโนมัติ';
