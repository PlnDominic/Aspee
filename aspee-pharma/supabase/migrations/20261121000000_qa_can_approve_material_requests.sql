-- QA never received Production's material-request approvals on
-- /qa/in-process: material_requests RLS was limited to production_roles, which
-- excludes 'Quality Assurance', so the "Pending QA" query returned zero rows
-- for QA users (Super Admin could see them).
--
-- QA must also write to material_requests (the page sets qa_status /
-- qa_approved_at / qa_notes on approve/reject), so it joins the write roles
-- there. material_request_items stays read-only for QA.

DO $$
DECLARE
    production_roles text[] := ARRAY['Super Admin','Production Manager','Store Manager','Accountant'];
BEGIN
    PERFORM public._set_module_rls('material_requests', production_roles || ARRAY['Quality Assurance']);
    PERFORM public._set_module_rls('material_request_items', production_roles, ARRAY['Quality Assurance']);
END $$;
