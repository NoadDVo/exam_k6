-- Cơ sở dữ liệu cho phòng thi. Dán toàn bộ vào Supabase > SQL Editor > Run.
-- Chạy lại nhiều lần không mất dữ liệu.

create table if not exists public.teachers (
  email text primary key check (email = lower(email)),
  name  text not null
);

create table if not exists public.exams (
  code       text primary key check (code ~ '^[0-9]{4,6}$'),
  owner      text not null references public.teachers(email) on update cascade,
  info       jsonb not null,                    -- tên đề, thời gian, số câu... (không có đáp án)
  data       jsonb not null,                    -- toàn bộ đề, đáp án, lời giải
  images     jsonb not null default '{}'::jsonb,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists exams_owner_idx on public.exams (owner, created_at desc);

create table if not exists public.attempts (
  id                uuid primary key default gen_random_uuid(),
  exam_code         text not null references public.exams(code) on delete cascade,
  token_hash        text,                       -- null = giáo viên cho phép vào lại từ máy khác
  student_name      text not null,
  student_class     text not null,
  name_key          text not null,
  class_key         text not null,
  mode              text not null check (mode in ('exam', 'practice')),
  started_at        timestamptz not null default now(),
  deadline          timestamptz,                -- null ở chế độ ôn tập
  remaining_seconds integer,
  question_order    jsonb not null,
  answers           jsonb not null default '{}'::jsonb,
  violations        integer not null default 0,
  saved_at          timestamptz not null default now(),
  submitted_at      timestamptz,
  is_timeout        boolean not null default false,
  score             numeric,
  result            jsonb
);
-- Mỗi học sinh chỉ có một bài đang làm dở cho mỗi đề
create unique index if not exists attempts_one_open_idx
  on public.attempts (exam_code, name_key, class_key) where submitted_at is null;
create index if not exists attempts_exam_idx on public.attempts (exam_code, submitted_at);

-- Danh sách lớp: students = [{"id": "...", "name": "Nguyễn Văn An"}]
create table if not exists public.classes (
  id         uuid primary key default gen_random_uuid(),
  owner      text not null references public.teachers(email) on update cascade,
  name       text not null,
  students   jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists classes_owner_idx on public.classes (owner, name);

-- Đề gắn với lớp nào thì học sinh chọn tên trong danh sách lớp đó; rỗng = học sinh tự gõ tên
alter table public.exams    add column if not exists class_ids  jsonb not null default '[]'::jsonb;
-- Số lần làm tối đa của học sinh lớp này với mỗi đề (0 = không giới hạn)
alter table public.classes  add column if not exists max_attempts integer not null default 0;
alter table public.attempts add column if not exists class_id   uuid;
alter table public.attempts add column if not exists student_id text;

-- Trình duyệt không được truy cập trực tiếp: chỉ máy chủ (secret key) đọc và ghi.
alter table public.teachers enable row level security;
alter table public.exams    enable row level security;
alter table public.attempts enable row level security;
alter table public.classes  enable row level security;
revoke all on public.teachers, public.exams, public.attempts, public.classes from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.teachers, public.exams, public.attempts, public.classes to service_role;

-- Thêm giáo viên: email phải trùng với tài khoản tạo ở Authentication > Users.
-- insert into public.teachers (email, name) values ('ban@gmail.com', 'Thầy NoadDVo');
