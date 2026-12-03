export type SubmitAction =
  | 'ignore_in_flight'
  | 'create_new_report'
  | 'retry_ai_for_existing_report';

export function resolveSubmitAction(params: {
  inFlight: boolean;
  savedReportId: string | null;
}): SubmitAction {
  if (params.inFlight) {
    return 'ignore_in_flight';
  }
  if (params.savedReportId) {
    return 'retry_ai_for_existing_report';
  }
  return 'create_new_report';
}
