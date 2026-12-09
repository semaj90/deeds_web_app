export function retryFailedJob(attempts: number): boolean {
  return attempts < 3;
}
