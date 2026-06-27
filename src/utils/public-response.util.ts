import type { PipelineMetadata } from '../types';

export function sanitizePublicMetadata(
  metadata: PipelineMetadata | undefined | null,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  const clarificationOptions = metadata?.clarificationOptions;
  const confirmationFooter = metadata?.confirmationFooter;
  const actionFooter = (metadata as any)?.actionFooter;
  const slotFillingFooter = metadata?.slotFillingFooter;
  const partialSuccess = (metadata as any)?.partialSuccess;
  const completedTasks = (metadata as any)?.completedTasks;
  const pendingTasks = (metadata as any)?.pendingTasks;

  return {
    totalTime: metadata?.totalTime ?? metadata?.durationMs ?? 0,
    ...(clarificationOptions ? { clarificationOptions } : {}),
    ...(confirmationFooter ? { confirmationFooter } : {}),
    ...(actionFooter ? { actionFooter } : {}),
    ...(slotFillingFooter ? { slotFillingFooter } : {}),
    ...(partialSuccess ? { partialSuccess } : {}),
    ...(completedTasks ? { completedTasks } : {}),
    ...(pendingTasks ? { pendingTasks } : {}),
    ...(extra || {})
  };
}
