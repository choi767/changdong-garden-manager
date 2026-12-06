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
