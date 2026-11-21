-- Same class of bug as 20261121000000: pages and modals that cross the
-- QA <-> Production <-> Stores boundary were blocked by role-scoped RLS, so
-- rows silently came back empty or inserts failed.
--
--   * ProductionCompletionModal inserts the 'Quarantine' qa_finished_products
--     record when a job order completes. qa_roles excludes Production Manager,
--     so the insert failed (surfaced only as a non-fatal toast) and QA never
--     received the finished batch.
--   * Production/Store Managers couldn't read QA results (finished products,
--     in-process, internal reports) they are meant to act on.
--   * QA couldn't read bill_of_materials / bom_items, though /production is
--     open to QA in routePermissions.ts.
--   * QA couldn't raise an NCR from a failed IPC record: non_conformances was
--     Super Admin / Internal Auditor only.
--
-- Extra roles below are read-only unless a policy says otherwise.

DO $$
DECLARE
    qa_roles         text[] := ARRAY['Super Admin','Quality Assurance','Accountant'];
    production_roles text[] := ARRAY['Super Admin','Production Manager','Store Manager','Accountant'];
    audit_roles      text[] := ARRAY['Super Admin','Internal Auditor'];
BEGIN
    PERFORM public._set_module_rls('qa_finished_products', qa_roles, ARRAY['Production Manager','Store Manager']);
    PERFORM public._set_module_rls('qa_in_process', qa_roles, ARRAY['Production Manager']);
    PERFORM public._set_module_rls('qa_internal_reports', qa_roles, ARRAY['Store Manager']);
    PERFORM public._set_module_rls('qa_internal_report_items', qa_roles, ARRAY['Store Manager']);

    PERFORM public._set_module_rls('bill_of_materials', production_roles, ARRAY['Quality Assurance']);
    PERFORM public._set_module_rls('bom_items', production_roles, ARRAY['Quality Assurance']);

    PERFORM public._set_module_rls('non_conformances', audit_roles, ARRAY['Managing Director','Quality Assurance']);
END $$;

-- Production hands completed batches to QA: insert-only, no edit/delete.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'qa_finished_products') THEN
        DROP POLICY IF EXISTS qa_finished_products_production_handoff ON public.qa_finished_products;
        CREATE POLICY qa_finished_products_production_handoff ON public.qa_finished_products
            FOR INSERT TO authenticated
            WITH CHECK (public.app_role_ok(ARRAY['Production Manager']::text[]));
    END IF;

    -- QA raises NCRs from failed IPC records: insert-only (no edit/delete of NCRs).
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'non_conformances') THEN
        DROP POLICY IF EXISTS non_conformances_qa_raise ON public.non_conformances;
        CREATE POLICY non_conformances_qa_raise ON public.non_conformances
            FOR INSERT TO authenticated
            WITH CHECK (public.app_role_ok(ARRAY['Quality Assurance']::text[]));
    END IF;
END $$;
