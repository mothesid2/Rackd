drop function if exists public.sf_push_prune();
drop function if exists public.sf_push_touch(uuid[]);
drop function if exists public.sf_push_remove(uuid[]);
drop function if exists public.sf_push_targets(uuid, text);
drop table if exists public.push_subscriptions;
