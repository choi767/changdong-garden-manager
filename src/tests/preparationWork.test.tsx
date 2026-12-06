import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createInitialData } from "../domain/services/seedData";
import { createBackupPayload, deserializeAppData, parseBackupPayload, serializeAppData } from "../infrastructure/repositories/appDataSerialization";
import { diffSnapshots } from "../infrastructure/repositories/cloudSnapshot";
import BedDetailPage from "../pages/BedDetailPage/BedDetailPage";
import HomePage from "../pages/HomePage/HomePage";
import ManagementSheetPage from "../pages/ManagementSheetPage/ManagementSheetPage";
import PreparationWorkPage from "../pages/PreparationWorkPage/PreparationWorkPage";
import { useGardenStore } from "../stores/gardenStore";

const repository = vi.hoisted(() => ({ save: vi.fn(), load: vi.fn() }));
vi.mock("../infrastructure/repositories/gardenRepositoryFactory", () => ({ createGardenRepository: () => repository }));
vi.mock("../infrastructure/database/gardenDb", () => ({ readStoredSnapshot: vi.fn(), writeSnapshot: vi.fn(async () => {}) }));
vi.mock("../utils/recordPhotos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/recordPhotos")>();
  return {
    ...actual,
    prepareRecordPhotos: async (files: File[], metadata: { photoDate: string; description: string }) => files.map((file) => ({
      ...metadata, imageBlob: file, thumbnailBlob: file, mimeType: file.type, fileSize: file.size * 2
    }))
  };
});

const first = "bed_1_1";
const second = "bed_1_2";
const third = "bed_1_3";
const current = () => useGardenStore.getState().data!;
const work = (workType: string, workDate = "2026-12-06") => ({ workDate, workType, content: "" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T01:00:00Z"));
  repository.save.mockReset().mockResolvedValue(undefined);
  repository.load.mockReset();
  useGardenStore.setState({ data: createInitialData(), notice: null });
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL() { return "blob:preparation-photo"; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("홈에서 여러 준비중 틀에 같은 작업과 사진을 한 번 저장한다", async () => {
  const store = useGardenStore.getState();
  await store.setBedPreparation(first, true);
  await store.setBedPreparation(second, true);
  render(<MemoryRouter>
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/preparation" element={<PreparationWorkPage />} />
    </Routes>
  </MemoryRouter>);
  fireEvent.click(screen.getByRole("link", { name: "준비작업 기록" }));
  expect(screen.queryByRole("checkbox", { name: "1-3" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "1-1" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "1-2" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "멀칭" }));
  fireEvent.change(screen.getByLabelText("준비작업 사진 (0/3, 선택)"), {
    target: { files: [new File(["photo"], "mulch.jpg", { type: "image/jpeg" })] }
  });
  fireEvent.click(screen.getByRole("button", { name: "준비작업 저장" }));
  await waitFor(() => expect(current().preparationWorkLogs).toHaveLength(1));
  const [entry] = current().preparationWorkLogs!;
  expect(entry.targets).toEqual([{ bedId: first, membershipId: null }, { bedId: second, membershipId: null }]);
  expect(current().photos).toHaveLength(1);
  expect(current().photos[0]).toMatchObject({ managementSheetId: null, recordType: "PREPARATION", recordId: entry.id });
  expect(current().managementGroups).toHaveLength(0);

  const serialized = await serializeAppData(current());
  const restored = deserializeAppData(parseBackupPayload(JSON.stringify(createBackupPayload(serialized))).data);
  expect(restored.preparationWorkLogs).toEqual(current().preparationWorkLogs);
  expect(restored.photos[0]).toMatchObject({ recordId: entry.id, imageBlob: { size: 5 } });
  const previous = await serializeAppData(createInitialData());
  expect(diffSnapshots(previous, serialized).preparationWorkLogs).toEqual({ upserts: [entry], deleteIds: [] });
  const { preparationWorkLogs: _newCollection, ...oldBackup } = previous;
  const restoredOld = await serializeAppData(deserializeAppData(oldBackup));
  expect(diffSnapshots(serialized, restoredOld).preparationWorkLogs).toEqual({ upserts: [], deleteIds: [entry.id] });
});

it("작업일이 비었을 때 화면에 이유를 표시하고 과거 작업일은 사진 없이 저장한다", async () => {
  const store = useGardenStore.getState();
  const previous = await store.createGroup([first], "2026-08-01");
  await store.closeManagement(previous.id, "2026-08-18");
  await store.setBedPreparation(first, true);
  render(<MemoryRouter initialEntries={[`/preparation?bedId=${first}`]}>
    <PreparationWorkPage />
  </MemoryRouter>);

  const saveButton = screen.getByRole("button", { name: "준비작업 저장" });
  const dateInput = screen.getByLabelText<HTMLInputElement>("작업일");
  expect(saveButton.closest("form")).toHaveAttribute("novalidate");
  fireEvent.click(screen.getByRole("checkbox", { name: "방제(토양 수작업벌레잡기)" }));
  dateInput.value = "";
  fireEvent.click(saveButton);
  expect(screen.getByRole("alert")).toHaveTextContent("작업일의 연도, 월, 일을 모두 입력해 주세요.");
  expect(current().preparationWorkLogs).toHaveLength(0);

  dateInput.value = "2026-10-10";
  fireEvent.click(saveButton);
  expect(await screen.findByText("2026-10-10 준비작업을 저장했습니다.")).toHaveAttribute("role", "status");
  expect(current().preparationWorkLogs?.[0]).toMatchObject({ workDate: "2026-10-10", workType: "방제(토양 수작업벌레잡기)" });
  expect(current().photos).toHaveLength(0);
});

it("같은 날 여러 편입이 있어도 준비 이력을 틀별로 연결하고 관리표에서 한 번씩만 표시한다", async () => {
  const store = useGardenStore.getState();
  await store.setBedPreparation(first, true);
  await store.setBedPreparation(second, true);
  await store.setBedPreparation(third, true);
  await store.addPreparationWork({ bedIds: [first, second, third] }, work("멀칭"), []);
  await store.setBedPreparation(first, false);
  const sheet = await store.createGroup([first], "2026-12-01");
  const otherSheet = await store.createGroup([third], "2026-12-06");
  await store.addBedsToGroup(sheet.managementGroupId, [second]);
  const [firstMembership, thirdMembership, secondMembership] = current().memberships;
  expect(current().preparationWorkLogs![0].targets).toEqual([
    { bedId: first, membershipId: firstMembership.id },
    { bedId: second, membershipId: secondMembership.id },
    { bedId: third, membershipId: thirdMembership.id }
  ]);
  await store.removeBedsFromGroup(sheet.managementGroupId, [first]);
  vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
  await store.setBedPreparation(first, true);
  await store.addPreparationWork({ bedIds: [first] }, work("경운"), []);
  await store.addBedsToGroup(sheet.managementGroupId, [first]);
  const rejoined = current().memberships.at(-1)!;
  expect(current().preparationWorkLogs![1].targets[0].membershipId).toBe(rejoined.id);

  render(<MemoryRouter initialEntries={[`/sheets/${sheet.id}`]}>
    <Routes>
      <Route path="/sheets/:sheetId" element={<ManagementSheetPage />} />
      <Route path="/beds/:bedId" element={<BedDetailPage />} />
    </Routes>
  </MemoryRouter>);
  const section = within(screen.getByRole("heading", { name: "틀별 준비작업" }).closest("section")!);
  expect(section.getAllByText("멀칭")).toHaveLength(1);
  expect(section.getByText("멀칭").parentElement).toHaveTextContent(/1-1 1차.*1-2/);
  expect(section.getByText("멀칭").parentElement).not.toHaveTextContent("1-3");
  expect(section.getByText("경운").parentElement).toHaveTextContent("1-1 2차");

  fireEvent.click(section.getByRole("button", { name: "누락 준비작업 추가" }));
  fireEvent.click(section.getByRole("checkbox", { name: /1-1 1차/ }));
  fireEvent.click(section.getByRole("checkbox", { name: /1-2 .*편입/ }));
  fireEvent.click(section.getByRole("checkbox", { name: "흙 보충" }));
  fireEvent.click(section.getByRole("button", { name: "준비작업 저장" }));
  await waitFor(() => expect(section.getByText("흙 보충").parentElement).toHaveTextContent("1-1 1차"));
  expect(current().preparationWorkLogs!.at(-1)?.targets.map((target) => target.membershipId)).toEqual([firstMembership.id, secondMembership.id]);
  expect(thirdMembership.managementGroupId).toBe(otherSheet.managementGroupId);
});

it("현재 준비 상태가 바뀐 틀이 있으면 일괄 저장을 막고 삭제된 관리표의 작업은 다시 연결하지 않는다", async () => {
  const store = useGardenStore.getState();
  await store.setBedPreparation(first, true);
  await expect(store.addPreparationWork({ bedIds: [first, second] }, work("멀칭"), [])).rejects.toThrow("1-2");
  expect(current().preparationWorkLogs).toHaveLength(0);
  const photo = { imageBlob: new Blob(["photo"]), thumbnailBlob: new Blob(["photo"]), mimeType: "image/jpeg", fileSize: 10, photoDate: "2026-12-06", description: "경운" };
  await store.addPreparationWork({ bedIds: [first] }, work("경운"), [photo]);
  repository.save.mockRejectedValueOnce(new Error("저장 실패"));
  await expect(store.createGroup([first], "2026-12-06")).rejects.toThrow("저장 실패");
  expect(current().preparationWorkLogs![0].targets[0].membershipId).toBeNull();
  const sheet = await store.createGroup([first], "2026-12-06");
  const linked = current().preparationWorkLogs![0].targets[0].membershipId;
  await store.deleteManagement(sheet.id);
  expect(current().photos).toHaveLength(1);
  await store.createGroup([first], "2026-12-06");
  expect(current().preparationWorkLogs![0].targets[0].membershipId).toBe(linked);
  expect(current().memberships.some((item) => item.id === linked)).toBe(false);
});

it("같은 날 재배를 끝내고 준비한 뒤 저장과 편입을 연달아 요청해도 준비작업이 누락되지 않는다", async () => {
  const store = useGardenStore.getState();
  const oldSheet = await store.createGroup([first], "2026-12-01");
  await store.closeManagement(oldSheet.id, "2026-12-06");
  await store.setBedPreparation(first, true);
  await expect(store.addPreparationWork({ bedIds: [first] }, work("경운", "2026-12-05"), [])).rejects.toThrow("직전 관리가 끝난 날");
  const saveWork = store.addPreparationWork({ bedIds: [first] }, work("경운"), []);
  const startGrowing = store.createGroup([first], "2026-12-06");
  const [, newSheet] = await Promise.all([saveWork, startGrowing]);
  const [oldMembership, newMembership] = current().memberships;
  expect(newMembership.managementGroupId).toBe(newSheet.managementGroupId);
  expect(current().preparationWorkLogs![0].targets[0].membershipId).toBe(newMembership.id);
  expect(oldMembership.isCurrent).toBe(false);
  await store.updateManagementBasicInfo(newSheet.id, { startDate: "2026-12-02", endDate: null });
  expect(current().preparationWorkLogs![0].targets[0].membershipId).toBe(newMembership.id);
});

it("관리표에서 공유 준비작업을 수정하고 틀 상세에서 사진과 함께 삭제한다", async () => {
  const store = useGardenStore.getState();
  await store.setBedPreparation(first, true);
  await store.setBedPreparation(second, true);
  const photo = { imageBlob: new Blob(["photo"]), thumbnailBlob: new Blob(["thumb"]), mimeType: "image/jpeg",
    fileSize: 10, photoDate: "2026-12-06", description: "준비작업 사진" };
  await store.addPreparationWork({ bedIds: [first, second] }, work("로터리, 멀칭"), [photo]);
  const sheet = await store.createGroup([first], "2026-12-06");
  const original = current().preparationWorkLogs![0];
  const originalPhoto = current().photos[0];
  const page = render(<MemoryRouter initialEntries={[`/sheets/${sheet.id}`]}>
    <Routes><Route path="/sheets/:sheetId" element={<ManagementSheetPage />} /></Routes>
  </MemoryRouter>);
  const section = within(screen.getByRole("heading", { name: "틀별 준비작업" }).closest("section")!);
  const regularOptions = within(screen.getByRole("heading", { name: "작업이력 및 일정" }).closest("form")!)
    .getAllByRole("checkbox").map((checkbox) => checkbox.parentElement?.textContent);
  fireEvent.click(section.getByRole("button", { name: "수정" }));
  const dialog = within(screen.getByRole("dialog", { name: "준비작업 수정" }));
  expect(dialog.getAllByRole("checkbox").map((checkbox) => checkbox.parentElement?.textContent)).toEqual(regularOptions);
  expect(dialog.getByText(/틀 1-1, 1-2의 이력/)).toBeInTheDocument();
  fireEvent.change(dialog.getByLabelText("작업내용"), { target: { value: "작업 메모 수정" } });
  fireEvent.click(dialog.getByRole("button", { name: "수정 저장" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "준비작업 수정" })).not.toBeInTheDocument());
  expect(current().preparationWorkLogs![0]).toEqual({ ...original, content: "작업 메모 수정" });
  expect(current().photos[0]).toEqual(originalPhoto);
  page.unmount();

  render(<MemoryRouter initialEntries={[`/beds/${second}`]}>
    <Routes><Route path="/beds/:bedId" element={<BedDetailPage />} /></Routes>
  </MemoryRouter>);
  expect(screen.getByText("작업 메모 수정")).toBeInTheDocument();
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    const remove = screen.getByRole("button", { name: "삭제" });
    fireEvent.click(remove);
    expect(current().preparationWorkLogs).toHaveLength(1);
    fireEvent.click(remove);
    await screen.findByText("기록된 준비작업이 없습니다.");
    expect(confirm).toHaveBeenCalledWith("틀 1-1, 1-2의 준비작업 기록과 첨부 사진을 삭제할까요?");
    expect(current().photos).toHaveLength(0);
  } finally {
    confirm.mockRestore();
  }
});
