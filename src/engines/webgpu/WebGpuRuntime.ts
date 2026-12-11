/* Runtime WebGPU do CLI: info real do adaptador + kernel de computação executado na GPU com readback. */

export interface WebGpuInfo { available: boolean; adapterName?: string; features: string[]; isFallbackAdapter?: boolean; error?: string }

export async function getWebGpuInfo(): Promise<WebGpuInfo> {
  const nav = navigator as any;
  if (!nav.gpu) return { available: false, features: [], error: 'navigator.gpu indisponível neste navegador' };
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) return { available: false, features: [], error: 'nenhum adaptador WebGPU retornado' };
    let name: string | undefined;
    try { const info = adapter.info || (await adapter.requestAdapterInfo?.()); name = info?.description || info?.device || info?.vendor; } catch { /* ignore */ }
    return { available: true, adapterName: name, features: [...adapter.features.values()].map(String), isFallbackAdapter: adapter.isFallbackAdapter };
  } catch (e: any) {
    return { available: false, features: [], error: e?.message || String(e) };
  }
}

export interface GpuKernelResult {
  n: number;
  ms: number;
  first: number;
  last: number;
  verified: boolean;
  adapterName?: string;
}

/** Kernel de compute real: out[i] = a[i] + b[i] na GPU, com cópia de volta (readback) e verificação.
    Todos os buffers/device são destruídos em finally — inclusive em erro de pipeline/readback/device-lost. */
export async function runVectorAddKernel(requestedN: number): Promise<GpuKernelResult> {
  const nav = navigator as any;
  if (!nav.gpu) throw new Error('WebGPU indisponível — kernel GPU não executado (use kernel run sum/matrix no JS/WASM)');
  const n = Math.min(1 << 20, Math.max(64, Math.floor(requestedN) || 1024));

  const adapter = await nav.gpu.requestAdapter();
  if (!adapter) throw new Error('Nenhum adaptador WebGPU disponível');
  const device = await adapter.requestDevice();

  let adapterName: string | undefined;
  try { const info = adapter.info || (await adapter.requestAdapterInfo?.()); adapterName = info?.description || info?.device; } catch { /* ignore */ }

  const buffers: any[] = [];
  const track = (b: any) => { buffers.push(b); return b; };
  let deviceLost = false;
  const onLost = () => { deviceLost = true; };
  try { device.lost?.then?.(onLost)?.catch?.(() => undefined); } catch { /* ignore */ }

  try {
    const maxBuf = device.limits?.maxStorageBufferBindingSize ?? Infinity;
    if (n * 4 > maxBuf) throw new Error(`n=${n} excede maxStorageBufferBindingSize (${maxBuf} bytes) deste device — reduza o kernel.`);
    const maxAlloc = device.limits?.maxBufferSize ?? Infinity;
    if (n * 4 > maxAlloc) throw new Error(`buffer de ${n * 4} bytes excede maxBufferSize (${maxAlloc}).`);

    const aData = new Float32Array(n);
    const bData = new Float32Array(n);
    for (let i = 0; i < n; i++) { aData[i] = i * 0.5; bData[i] = 2; }

    const makeStorage = (data: Float32Array, usage: number) => {
      const buf = track(device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true }));
      new Float32Array(buf.getMappedRange()).set(data);
      buf.unmap();
      return buf;
    };

    const aBuf = makeStorage(aData, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const bBuf = makeStorage(bData, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
    const outBuf = track(device.createBuffer({ size: n * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }));
    const readBuf = track(device.createBuffer({ size: n * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));

    const shader = device.createShaderModule({
      code: `
        @group(0) @binding(0) var<storage, read> a: array<f32>;
        @group(0) @binding(1) var<storage, read> b: array<f32>;
        @group(0) @binding(2) var<storage, read_write> outv: array<f32>;
        @compute @workgroup_size(64)
        fn main(@builtin(global_invocation_id) id: vec3<u32>) {
          let i = id.x;
          if (i < ${n}u) { outv[i] = a[i] + b[i]; }
        }`,
    });

    const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module: shader, entryPoint: 'main' } });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: aBuf } },
        { binding: 1, resource: { buffer: bBuf } },
        { binding: 2, resource: { buffer: outBuf } },
      ],
    });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(n / 64));
    pass.end();
    encoder.copyBufferToBuffer(outBuf, 0, readBuf, 0, n * 4);

    const t0 = performance.now();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    if (deviceLost) throw new Error('device WebGPU foi perdido durante o kernel (device lost)');
    await readBuf.mapAsync(GPUMapMode.READ);
    const ms = performance.now() - t0;

    const result = new Float32Array(readBuf.getMappedRange().slice(0));
    readBuf.unmap();

    const expectedFirst = aData[0] + bData[0];
    const expectedLast = aData[n - 1] + bData[n - 1];
    const verified = Math.abs(result[0] - expectedFirst) < 1e-4 && Math.abs(result[n - 1] - expectedLast) < 1e-3;
    return { n, ms, first: result[0], last: result[n - 1], verified, adapterName };
  } finally {
    for (const buf of buffers) { try { buf.destroy(); } catch { /* ignore */ } }
    try { device.destroy(); } catch { /* ignore */ }
  }
}
