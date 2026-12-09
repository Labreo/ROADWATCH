-- rti_request only reads public rows, so it runs with the caller's rights.
-- The remaining SECURITY DEFINER functions (file_report, confirm_report,
-- submit_ride, bump_spots) are the intended, checked write/aggregate gates.
alter function public.rti_request(bigint) security invoker;
