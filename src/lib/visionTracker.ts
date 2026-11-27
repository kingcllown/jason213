import type { BoundingBox, TrackedCandidate } from '../types/mineral.ts';

interface GridCell {
  gx: number;
  gy: number;
  energy: number;
}

const GRID_COLS = 16;
const GRID_ROWS = 12;

function computeIoU(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

function computeSignature(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  box: BoundingBox
): string {
  const startX = Math.max(0, Math.floor(box.x * width));
  const startY = Math.max(0, Math.floor(box.y * height));
  const endX = Math.min(width, Math.ceil((box.x + box.width) * width));
  const endY = Math.min(height, Math.ceil((box.y + box.height) * height));

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  const stepX = Math.max(1, Math.floor((endX - startX) / 6));
  const stepY = Math.max(1, Math.floor((endY - startY) / 6));

  for (let y = startY; y < endY; y += stepY) {
    for (let x = startX; x < endX; x += stepX) {
      const idx = (y * width + x) * 4;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      count++;
    }
  }
  if (count === 0) return 'sig-empty';
  // Quantize color & coarse spatial bin for duplicate resistance across minor camera jitter
  const qr = Math.round(rSum / count / 18);
  const qg = Math.round(gSum / count / 18);
  const qb = Math.round(bSum / count / 18);
  const cx = Math.round((box.x + box.width / 2) * 5);
  const cy = Math.round((box.y + box.height / 2) * 5);
  return `rh-${qr}-${qg}-${qb}-${cx}x${cy}`;
}

export class VisionCandidateTracker {
  private procCanvas: HTMLCanvasElement;
  private procCtx: CanvasRenderingContext2D;
  private cropCanvas: HTMLCanvasElement;
  private cropCtx: CanvasRenderingContext2D;
  private tracks: TrackedCandidate[] = [];
  private analyzedSignatures = new Map<string, number>();
  private trackCounter = 1;
  private prevGyro: { alpha: number; beta: number } | null = null;

  constructor() {
    this.procCanvas = document.createElement('canvas');
    this.procCanvas.width = 160;
    this.procCanvas.height = 120;
    this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true })!;

    this.cropCanvas = document.createElement('canvas');
    this.cropCtx = this.cropCanvas.getContext('2d')!;
  }

  public reset() {
    this.tracks = [];
    this.prevGyro = null;
  }

  public getTracks(): TrackedCandidate[] {
    return this.tracks;
  }

  public markTrackAnalyzing(trackId: string) {
    this.tracks = this.tracks.map((t) =>
      t.trackId === trackId ? { ...t, status: 'analyzing' } : t
    );
  }

  public applyAnalysisResult(
    trackId: string,
    signature: string,
    result: {
      decision: TrackedCandidate['decision'];
      shortLabel: string;
      confidence: number;
      report: TrackedCandidate['report'];
    }
  ) {
    const now = Date.now();
    this.analyzedSignatures.set(signature, now);
    this.tracks = this.tracks.map((t) =>
      t.trackId === trackId
        ? {
            ...t,
            status: 'evaluated',
            decision: result.decision,
            shortLabel: result.shortLabel,
            confidence: result.confidence,
            report: result.report,
            lastAnalyzedAt: now,
          }
        : t
    );
  }

  public releaseTrackToQueue(trackId: string) {
    this.tracks = this.tracks.map((t) =>
      t.trackId === trackId && t.status === 'analyzing' ? { ...t, status: 'queued' } : t
    );
  }

  /**
   * Detects multiple distinct rock/mineral candidate regions in the live frame
   * using edge energy + chroma contrast clustering, and tracks them across frames
   * with gyroscope-assisted stabilization.
   */
  public processVideoFrame(
    video: HTMLVideoElement,
    gyro?: { alpha: number | null; beta: number | null }
  ): TrackedCandidate[] {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return this.tracks;
    }

    const w = this.procCanvas.width;
    const h = this.procCanvas.height;
    this.procCtx.drawImage(video, 0, 0, w, h);
    const frame = this.procCtx.getImageData(0, 0, w, h);
    const data = frame.data;

    // Gyroscope-compensated shift for existing tracks
    let shiftX = 0;
    let shiftY = 0;
    if (gyro?.alpha !== null && gyro?.alpha !== undefined && gyro?.beta !== null && gyro?.beta !== undefined) {
      if (this.prevGyro) {
        let dAlpha = gyro.alpha - this.prevGyro.alpha;
        if (dAlpha > 180) dAlpha -= 360;
        if (dAlpha < -180) dAlpha += 360;
        const dBeta = gyro.beta - this.prevGyro.beta;
        shiftX = Math.max(-0.08, Math.min(0.08, dAlpha * 0.008));
        shiftY = Math.max(-0.08, Math.min(0.08, dBeta * 0.008));
      }
      this.prevGyro = { alpha: gyro.alpha, beta: gyro.beta };
    }

    const cellW = Math.floor(w / GRID_COLS);
    const cellH = Math.floor(h / GRID_ROWS);
    const gridEnergy: number[][] = Array.from({ length: GRID_ROWS }, () =>
      Array(GRID_COLS).fill(0)
    );

    // Compute local luminance edge energy + saturation contrast per cell
    for (let gy = 0; gy < GRID_ROWS; gy++) {
      for (let gx = 0; gx < GRID_COLS; gx++) {
        let edgeSum = 0;
        let satSum = 0;
        let samples = 0;
        const y0 = gy * cellH + 1;
        const x0 = gx * cellW + 1;
        for (let y = y0; y < (gy + 1) * cellH - 1; y += 2) {
          for (let x = x0; x < (gx + 1) * cellW - 1; x += 2) {
            const idx = (y * w + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;

            const idxR = (y * w + (x + 1)) * 4;
            const lumR = 0.299 * data[idxR] + 0.587 * data[idxR + 1] + 0.114 * data[idxR + 2];
            const idxD = ((y + 1) * w + x) * 4;
            const lumD = 0.299 * data[idxD] + 0.587 * data[idxD + 1] + 0.114 * data[idxD + 2];

            edgeSum += Math.abs(lum - lumR) + Math.abs(lum - lumD);
            const maxC = Math.max(r, g, b);
            const minC = Math.min(r, g, b);
            satSum += maxC - minC;
            samples++;
          }
        }
        const avgEdge = samples > 0 ? edgeSum / samples : 0;
        const avgSat = samples > 0 ? satSum / samples : 0;
        // Weight edge texture + mineral hue variance
        gridEnergy[gy][gx] = avgEdge * 1.15 + avgSat * 0.28;
      }
    }

    // Connected component clustering over active cells (avoid outer 1-cell border noise)
    const activeThreshold = 17;
    const visited = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(false));
    const detectedBoxes: Array<{ box: BoundingBox; score: number }> = [];

    for (let gy = 1; gy < GRID_ROWS - 1; gy++) {
      for (let gx = 1; gx < GRID_COLS - 1; gx++) {
        if (visited[gy][gx] || gridEnergy[gy][gx] < activeThreshold) continue;
        const queue: GridCell[] = [{ gx, gy, energy: gridEnergy[gy][gx] }];
        visited[gy][gx] = true;
        let minX = gx;
        let maxX = gx;
        let minY = gy;
        let maxY = gy;
        let totalEnergy = 0;
        let count = 0;

        while (queue.length > 0) {
          const cur = queue.shift()!;
          minX = Math.min(minX, cur.gx);
          maxX = Math.max(maxX, cur.gx);
          minY = Math.min(minY, cur.gy);
          maxY = Math.max(maxY, cur.gy);
          totalEnergy += cur.energy;
          count++;

          const dirs = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ];
          for (const [dx, dy] of dirs) {
            const nx = cur.gx + dx;
            const ny = cur.gy + dy;
            if (
              nx >= 1 &&
              nx < GRID_COLS - 1 &&
              ny >= 1 &&
              ny < GRID_ROWS - 1 &&
              !visited[ny][nx] &&
              gridEnergy[ny][nx] >= activeThreshold
            ) {
              visited[ny][nx] = true;
              queue.push({ gx: nx, gy: ny, energy: gridEnergy[ny][nx] });
            }
          }
        }

        const boxW = (maxX - minX + 1) / GRID_COLS;
        const boxH = (maxY - minY + 1) / GRID_ROWS;
        // Filter out tiny specks or full-frame washouts
        if (boxW >= 0.11 && boxH >= 0.11 && boxW <= 0.72 && boxH <= 0.72) {
          detectedBoxes.push({
            box: {
              x: Math.max(0.03, minX / GRID_COLS - 0.02),
              y: Math.max(0.05, minY / GRID_ROWS - 0.02),
              width: Math.min(0.92, boxW + 0.04),
              height: Math.min(0.88, boxH + 0.04),
            },
            score: totalEnergy / count,
          });
        }
      }
    }

    // Fallback center reticle candidate if uniform close-up rock fills the lens
    if (detectedBoxes.length === 0) {
      detectedBoxes.push({
        box: { x: 0.27, y: 0.26, width: 0.46, height: 0.44 },
        score: 20,
      });
    }

    // Keep top 4 distinct non-overlapping candidates
    detectedBoxes.sort((a, b) => b.score - a.score);
    const filteredDetections: Array<{ box: BoundingBox; score: number }> = [];
    for (const det of detectedBoxes) {
      if (filteredDetections.every((kept) => computeIoU(kept.box, det.box) < 0.35)) {
        filteredDetections.push(det);
      }
      if (filteredDetections.length >= 4) break;
    }

    const now = Date.now();
    const updatedTracks: TrackedCandidate[] = [];
    const usedPrevIds = new Set<string>();

    // Shift previous tracks with gyro delta before IoU matching
    const shiftedPrev = this.tracks.map((t) => ({
      ...t,
      box: {
        ...t.box,
        x: Math.max(0.02, Math.min(0.95 - t.box.width, t.box.x + shiftX)),
        y: Math.max(0.04, Math.min(0.94 - t.box.height, t.box.y + shiftY)),
      },
    }));

    for (const det of filteredDetections) {
      let bestMatch: TrackedCandidate | null = null;
      let bestIoU = 0.24;

      for (const prev of shiftedPrev) {
        if (usedPrevIds.has(prev.trackId)) continue;
        const iou = computeIoU(prev.box, det.box);
        if (iou > bestIoU) {
          bestIoU = iou;
          bestMatch = prev;
        }
      }

      const signature = computeSignature(data, w, h, det.box);
      const recentlyAnalyzed = this.analyzedSignatures.get(signature);
      const inCooldown = Boolean(recentlyAnalyzed && now - recentlyAnalyzed < 25_000);

      if (bestMatch) {
        usedPrevIds.add(bestMatch.trackId);
        // Smooth box interpolation to prevent jitter
        const smoothBox: BoundingBox = {
          x: bestMatch.box.x * 0.55 + det.box.x * 0.45,
          y: bestMatch.box.y * 0.55 + det.box.y * 0.45,
          width: bestMatch.box.width * 0.55 + det.box.width * 0.45,
          height: bestMatch.box.height * 0.55 + det.box.height * 0.45,
        };
        updatedTracks.push({
          ...bestMatch,
          box: smoothBox,
          salienceScore: det.score,
          lastSeenAt: now,
        });
      } else {
        const trackId = `C-${this.trackCounter++}`;
        updatedTracks.push({
          trackId,
          signature,
          box: det.box,
          salienceScore: det.score,
          status: inCooldown ? 'cooldown' : 'queued',
          lastSeenAt: now,
        });
      }
    }

    // Retain recently lost tracks briefly (900ms) for smooth persistence during quick panning
    for (const prev of shiftedPrev) {
      if (!usedPrevIds.has(prev.trackId) && now - prev.lastSeenAt < 900) {
        updatedTracks.push(prev);
      }
    }

    this.tracks = updatedTracks.slice(0, 5);
    return this.tracks;
  }

  public getNextCandidateForAi(): TrackedCandidate | null {
    const now = Date.now();
    const candidates = this.tracks
      .filter((t) => {
        if (t.status === 'analyzing' || t.status === 'evaluated') return false;
        const prevTs = this.analyzedSignatures.get(t.signature);
        if (prevTs && now - prevTs < 25_000) return false;
        return true;
      })
      .sort((a, b) => b.salienceScore - a.salienceScore);
    return candidates[0] ?? null;
  }

  /**
   * Crops the candidate region from the live video into a compressed JPEG
   * (base64 + small thumbnail data URL for collection storage).
   */
  public captureCandidateCrop(
    video: HTMLVideoElement,
    box: BoundingBox
  ): { imageBase64: string; thumbnailDataUrl: string } | null {
    if (video.readyState < 2 || video.videoWidth === 0) return null;

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const padX = box.width * 0.12;
    const padY = box.height * 0.12;
    const sx = Math.max(0, Math.floor((box.x - padX) * vw));
    const sy = Math.max(0, Math.floor((box.y - padY) * vh));
    const sw = Math.min(vw - sx, Math.ceil((box.width + padX * 2) * vw));
    const sh = Math.min(vh - sy, Math.ceil((box.height + padY * 2) * vh));

    if (sw < 32 || sh < 32) return null;

    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const dw = Math.max(64, Math.round(sw * scale));
    const dh = Math.max(64, Math.round(sh * scale));

    this.cropCanvas.width = dw;
    this.cropCanvas.height = dh;
    this.cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    const fullDataUrl = this.cropCanvas.toDataURL('image/jpeg', 0.8);
    const imageBase64 = fullDataUrl.split(',')[1] || '';

    // Smaller thumbnail for collection persistence
    const thumbW = 160;
    const thumbH = Math.max(90, Math.round((dh / dw) * thumbW));
    this.cropCanvas.width = thumbW;
    this.cropCanvas.height = thumbH;
    this.cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, thumbW, thumbH);
    const thumbnailDataUrl = this.cropCanvas.toDataURL('image/jpeg', 0.65);

    return { imageBase64, thumbnailDataUrl };
  }
}
