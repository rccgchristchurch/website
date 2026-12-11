-- Delete the test rows left from building and testing the website.
-- Test rows are recognised by: a name starting "TEST" or containing "Claude test",
-- a message saying "safe to delete" / "safe to ignore", or an @example.com / @example.org email.
-- Real reviewer feedback and real form entries do not match these.
--
-- STEP 1 (preview): select and run only this first statement. Nothing is deleted.

select 'feedback' as table_name, id, created_at, name, left(message, 80) as detail
  from public.feedback
 where name ~* '^test\M' or name ~* 'claude test' or message ~* 'safe to (delete|ignore)'
union all
select 'form_submissions', id, created_at, name, form_type || ': ' || left(answers::text, 70)
  from public.form_submissions
 where name ~* '^test\M' or name ~* 'claude test' or email ~* '@example\.(com|org)$'
    or answers::text ~* 'safe to (delete|ignore)'
union all
select 'business_directory', id, created_at, business_name, coalesce(email, '')
  from public.business_directory
 where business_name ~* '^test\M' or business_name = 'x' or email ~* '@example\.(com|org)$'
    or description ~* 'safe to (delete|ignore)'
union all
select 'newsletter_subscribers', id, created_at, coalesce(name, ''), email
  from public.newsletter_subscribers
 where email ~* '@example\.(com|org)$'
order by 1, 3;


-- STEP 2 (delete): when the preview shows only test rows, select and run this block.
-- It uses exactly the same rules as the preview. Deleted rows cannot be recovered.

begin;
delete from public.feedback
 where name ~* '^test\M' or name ~* 'claude test' or message ~* 'safe to (delete|ignore)';
delete from public.form_submissions
 where name ~* '^test\M' or name ~* 'claude test' or email ~* '@example\.(com|org)$'
    or answers::text ~* 'safe to (delete|ignore)';
delete from public.business_directory
 where business_name ~* '^test\M' or business_name = 'x' or email ~* '@example\.(com|org)$'
    or description ~* 'safe to (delete|ignore)';
delete from public.newsletter_subscribers
 where email ~* '@example\.(com|org)$';
commit;
