-- 2026-11-29 (security fix chain, M3): database-level sold-out cap.
-- buyTicket's count-then-insert runs in a transaction, but libsql/Turso
-- transactions are not serializable, so two simultaneous buys could
-- still oversell a type. This trigger is the backstop: an insert that
-- would take a ticket type past its quantity is refused by the database
-- itself, in the same statement. Refunded tickets free their place, as
-- in the application check. Types with no row (or no quantity) are
-- untouched: the comparison is NULL and the trigger does not fire.
CREATE TRIGGER tickets_sold_out_guard
BEFORE INSERT ON tickets
FOR EACH ROW
WHEN (SELECT COUNT(*) FROM tickets WHERE ticket_type_id = NEW.ticket_type_id AND status <> 'refunded')
   >= (SELECT quantity FROM ticket_types WHERE id = NEW.ticket_type_id)
BEGIN
  SELECT RAISE(ABORT, 'That ticket type is sold out.');
END;
