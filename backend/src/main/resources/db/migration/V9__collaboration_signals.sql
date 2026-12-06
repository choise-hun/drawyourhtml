-- F7 §5: publish only the affected project ID, at transaction commit.
CREATE FUNCTION collaboration_project_changed() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'projects' THEN
        PERFORM pg_notify('dyh_collaboration_v1', OLD.id::text);
    ELSIF TG_OP = 'DELETE' THEN
        PERFORM pg_notify('dyh_collaboration_v1', OLD.project_id::text);
    ELSE
        PERFORM pg_notify('dyh_collaboration_v1', NEW.project_id::text);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER collaboration_project_update
AFTER UPDATE ON projects FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
EXECUTE FUNCTION collaboration_project_changed();

CREATE TRIGGER collaboration_project_delete
AFTER DELETE ON projects FOR EACH ROW EXECUTE FUNCTION collaboration_project_changed();

CREATE TRIGGER collaboration_member_insert_delete
AFTER INSERT OR DELETE ON project_members FOR EACH ROW EXECUTE FUNCTION collaboration_project_changed();

CREATE TRIGGER collaboration_member_update
AFTER UPDATE ON project_members FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
EXECUTE FUNCTION collaboration_project_changed();

CREATE TRIGGER collaboration_frame_revision
AFTER UPDATE OF revision ON frames FOR EACH ROW WHEN (NEW.revision > OLD.revision)
EXECUTE FUNCTION collaboration_project_changed();
