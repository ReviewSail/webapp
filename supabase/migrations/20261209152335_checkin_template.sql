-- Hosts can reword the check-in during the stay (Settings -> Templates).
-- Stored like the other wordings, as its own message_templates type.
alter table public.message_templates drop constraint message_templates_type_check;
alter table public.message_templates add constraint message_templates_type_check
  check (type = any (array['email', 'sms', 'sms_reminder', 'checkin']));
