-- Run this AFTER creating the logins in Authentication > Users.
-- Replace the two emails below with the real ones, then press Run.
-- It puts those logins on the dashboard list. Anyone not on this list
-- can sign in but sees nothing.

insert into public.admins (user_id, label)
select id, 'Mom' from auth.users where email = 'MOMS-EMAIL@example.com'
on conflict (user_id) do nothing;

insert into public.admins (user_id, label)
select id, 'Me' from auth.users where email = 'YOUR-EMAIL@example.com'
on conflict (user_id) do nothing;

-- Check: this should list 2 rows.
select a.label, u.email from public.admins a join auth.users u on u.id = a.user_id;
