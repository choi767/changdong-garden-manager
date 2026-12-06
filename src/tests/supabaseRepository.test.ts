import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialData } from "../domain/services/seedData";
import { serializeAppData } from "../infrastructure/repositories/appDataSerialization";
import { CloudConflictError, SupabaseGardenRepository } from "../infrastructure/repositories/SupabaseGardenRepository";

const mocks = vi.hoisted(() => ({ row: vi.fn(), rpc: vi.fn(), upload: vi.fn(), download: vi.fn() }));
vi.mock("../infrastructure/supabaseClient", () => ({ getSupabaseClient: () => ({
  from: () => ({ select: () => ({ eq: () => ({ abortSignal: () => ({ maybeSingle: mocks.row }) }) }) }),
  rpc: mocks.rpc,
  storage: { from: () => ({ upload: mocks.upload, download: mocks.download }) }
}) }));

beforeEach(() => vi.clearAllMocks());

async function setup() {
  const data = createInitialData();
  const snapshot = { ...await serializeAppData(data), _cloudStorageVersion: 3 };
  mocks.row.mockResolvedValue({ data: { id: "main", data: snapshot, revision: 20 }, error: null });
  const repository = new SupabaseGardenRepository({ url: "https://example.supabase.co", anonKey: "test", snapshotId: "main" });
  await repository.load();
  return { data, repository };
}

describe("Supabase incremental saves", () => {
  it("shows records before photos finish and rejects saving an incomplete preview", async () => {
    const { data, repository } = await setup();
    const snapshot = await serializeAppData(data);
    snapshot.photos.push({ id: "offline-photo", managementSheetId: "sheet", managementSheetPlantId: null,
      recordType: null, recordId: null, description: "", photoDate: "", createdAt: "", mimeType: "image/jpeg", fileSize: 1,
      imageBlobDataUrl: "", thumbnailBlobDataUrl: "" });
    Object.assign(snapshot.photos[0], { imagePath: "main/photo" });
    mocks.row.mockResolvedValue({ data: { id: "main", data: snapshot, revision: 21 }, error: null });
    mocks.download.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });
    const preview = vi.fn();
    await expect(repository.load(preview)).rejects.toThrow("Failed to fetch");
    expect(preview).toHaveBeenCalledOnce();
    const partial = preview.mock.calls[0][0];
    expect(partial.beds).toHaveLength(data.beds.length);
    expect(partial.photosPending).toBe(true);
    await expect(repository.save(partial)).rejects.toThrow("다시 불러온 뒤 저장");
    await expect(serializeAppData(partial)).rejects.toThrow("백업");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.download.mockResolvedValue({ data: new Blob(["photo"]), error: null });
    const recovered = await repository.load();
    expect(recovered.photosPending).toBeUndefined();
    expect(recovered.photos[0].imageBlob.size).toBe(5);
  });
  it("preserves the last confirmed revision and changes after a failed save", async () => {
    const { data, repository } = await setup();
    data.workLogs.push({ id: "new", managementSheetId: "sheet", managementSheetPlantId: null,
      workDate: "", workType: "", content: "new", author: "", batchId: null, createdAt: "", updatedAt: "" });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "offline" } });
    await expect(repository.save(data)).rejects.toThrow("offline");
    mocks.rpc.mockResolvedValueOnce({ data: [{ revision: 21 }], error: null });
    await repository.save(data);
    expect(mocks.rpc).toHaveBeenLastCalledWith("save_garden_changes_v3", {
      p_id: "main", p_expected_revision: 20,
      p_changes: { workLogs: { upserts: data.workLogs, deleteIds: [] } }
    });
    expect(mocks.upload).not.toHaveBeenCalled();
    await repository.save(data);
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("reports conflicts without falling back to a whole-snapshot overwrite", async () => {
    const { data, repository } = await setup();
    data.appSettings.push({ id: "setting", key: "test", value: "changed", updatedAt: "" });
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "GARDEN_SNAPSHOT_CONFLICT" } });
    await expect(repository.save(data)).rejects.toBeInstanceOf(CloudConflictError);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls[0][0]).toBe("save_garden_changes_v3");
  });
});
