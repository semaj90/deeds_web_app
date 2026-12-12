// Manual, read-only smoke for the isolated EG2 CPU ONNX challenger.
// It performs one synthetic embed request and never writes to Atlas stores.
import { runEg2CpuWorkerSmokeV1 } from './lib/eg2-cpu-worker-smoke-v1.mjs';

try {
  const receipt = await runEg2CpuWorkerSmokeV1();
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
