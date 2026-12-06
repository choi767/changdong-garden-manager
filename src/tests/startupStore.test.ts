import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialData } from "../domain/services/seedData";
import type { AppData } from "../domain/entities/models";
import { useGardenStore } from "../stores/gardenStore";

const mocks = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), read: vi.fn(), write: vi.fn() }));
vi.mock("../infrastructure/repositories/gardenRepositoryFactory", () => ({ createGardenRepository: () => ({ load: mocks.load, save: mocks.save }) }));
vi.mock("../infrastructure/database/gardenDb", () => ({ readStoredSnapshot: mocks.read, writeSnapshot: mocks.write }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  mocks.write.mockResolvedValue(undefined);
  mocks.read.mockResolvedValue(null);
  useGardenStore.setState({ data: null, loading: false, loadError: null, notice: null });
});
afterEach(() => vi.useRealTimers());

describe("startup data recovery", () => {
  it("기존 스냅샷에 존3의 빠진 틀만 추가하고 새 틀을 저장할 수 있다", async () => {
    const snapshot = createInitialData();
    snapshot.beds = snapshot.beds.filter((bed) => bed.zoneNumber !== 3 || bed.bedNumber <= 10);
    const existingBed = snapshot.beds.find((bed) => bed.id === "bed_3_10")!;
    existingBed.status = "ACTIVE";
    mocks.load.mockResolvedValue(snapshot);
    mocks.save.mockResolvedValue(undefined);

    await useGardenStore.getState().load();
    const beds = useGardenStore.getState().data!.beds.filter((bed) => bed.zoneNumber === 3);
    expect(beds.map((bed) => bed.displayCode)).toEqual(Array.from({ length: 18 }, (_, index) => `3-${index + 1}`));
    expect(beds.find((bed) => bed.id === existingBed.id)).toBe(existingBed);
    expect(beds.at(-1)).toMatchObject({ id: "bed_3_18", status: "FALLOW" });
    expect(mocks.save).toHaveBeenCalledOnce();

    await useGardenStore.getState().setBedPreparation("bed_3_18", true);
    const saved = mocks.save.mock.lastCall?.[0] as AppData;
    expect(saved.beds.filter((bed) => bed.zoneNumber === 3)).toHaveLength(18);
    expect(saved.beds.find((bed) => bed.id === "bed_3_18")?.status).toBe("PREPARING");
  });

  it("다른 기기가 먼저 존3 틀을 추가했다면 최신 스냅샷을 사용한다", async () => {
    const latest = createInitialData();
    const newBed = latest.beds.find((bed) => bed.id === "bed_3_18")!;
    newBed.status = "PREPARING";
    const older = { ...latest, beds: latest.beds.filter((bed) => bed.id !== newBed.id) };
    mocks.load.mockResolvedValueOnce(older).mockResolvedValueOnce(latest);
    mocks.save.mockRejectedValueOnce(Object.assign(new Error(), { name: "CloudConflictError" }));

    await useGardenStore.getState().load();
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(useGardenStore.getState().loadError).toBeNull();
    expect(useGardenStore.getState().data?.beds.find((bed) => bed.id === newBed.id)).toBe(newBed);
  });

  it("passes the last complete IndexedDB snapshot to the cloud loader for photo reuse", async () => {
    const cached = createInitialData();
    mocks.read.mockResolvedValue(cached);
    mocks.load.mockResolvedValue(createInitialData());
    await useGardenStore.getState().load();
    expect(mocks.load).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ beds: cached.beds }));
  });
  it("continues to the cloud when the phone cache never responds and combines concurrent loads", async () => {
    mocks.read.mockImplementation(() => new Promise(() => {}));
    mocks.load.mockResolvedValue(createInitialData());
    const first = useGardenStore.getState().load();
    const second = useGardenStore.getState().load();
    await vi.advanceTimersByTimeAsync(1500);
    await Promise.all([first, second]);
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(useGardenStore.getState().data?.beds.length).toBeGreaterThan(0);
    expect(useGardenStore.getState().loading).toBe(false);
  });

  it("keeps the map available after photo failure without caching or saving the preview, and recovers on retry", async () => {
    mocks.load.mockImplementationOnce(async (preview: (data: AppData) => void) => {
      preview({ ...createInitialData(), photosPending: true });
      throw new Error("사진을 불러오지 못했습니다: Failed to fetch");
    });
    await useGardenStore.getState().load();
    expect(useGardenStore.getState().data?.photosPending).toBe(true);
    expect(useGardenStore.getState().loadError).toBe("사진을 불러오지 못했습니다: Failed to fetch");
    expect(useGardenStore.getState().notice).toBeNull();
    expect(useGardenStore.getState().data?.beds.length).toBeGreaterThan(0);
    expect(mocks.write).not.toHaveBeenCalled();
    await expect(useGardenStore.getState().deletePlant("plant")).rejects.toThrow("조회만 가능");
    expect(mocks.save).not.toHaveBeenCalled();
    mocks.load.mockResolvedValue(createInitialData());
    await useGardenStore.getState().load();
    expect(useGardenStore.getState().data?.photosPending).toBeUndefined();
    expect(useGardenStore.getState().notice).toBeNull();
    expect(mocks.write).toHaveBeenCalledOnce();
  });
});
