import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createInitialData } from "../domain/services/seedData";
import BedDetailPage from "../pages/BedDetailPage/BedDetailPage";
import CreateManagementGroupPage from "../pages/CreateManagementGroupPage/CreateManagementGroupPage";
import HomePage from "../pages/HomePage/HomePage";
import { useGardenStore } from "../stores/gardenStore";

const repository = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("../infrastructure/repositories/gardenRepositoryFactory", () => ({ createGardenRepository: () => repository }));
vi.mock("../infrastructure/database/gardenDb", () => ({ readStoredSnapshot: vi.fn(), writeSnapshot: vi.fn(async () => {}) }));

beforeEach(() => {
  repository.save.mockReset().mockResolvedValue(undefined);
  useGardenStore.setState({ data: createInitialData(), notice: null });
});
afterEach(cleanup);

it("홈에서 틀을 준비중으로 변경하고 같은 틀로 관리를 시작한다", async () => {
  render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/beds/:bedId" element={<BedDetailPage />} />
        <Route path="/groups/new" element={<CreateManagementGroupPage />} />
        <Route path="/sheets/:sheetId" element={<p>생성된 관리표</p>} />
      </Routes>
    </MemoryRouter>
  );

  fireEvent.click(screen.getByTitle("1-1 휴경"));
  fireEvent.click(screen.getByRole("button", { name: "준비중으로 변경" }));
  expect(await screen.findByText("준비중", { selector: ".status-pill" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "휴경으로 변경" }));
  expect(await screen.findByText("휴경", { selector: ".status-pill" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "준비중으로 변경" }));
  expect(await screen.findByText("준비중", { selector: ".status-pill" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("link", { name: "재배 시작" }));
  await waitFor(() => expect(screen.getByTitle("1-1 준비중")).toHaveClass("preparing", "selected"));
  fireEvent.change(screen.getByLabelText("관리 시작일"), { target: { value: "2026-12-06" } });
  fireEvent.click(screen.getByRole("button", { name: "관리그룹 및 관리표 생성" }));
  expect(await screen.findByText("생성된 관리표")).toBeInTheDocument();

  const data = useGardenStore.getState().data!;
  expect(data.beds.find((bed) => bed.id === "bed_1_1")?.status).toBe("ACTIVE");
  expect(data.statusHistories.at(-1)).toMatchObject({ previousStatus: "PREPARING", newStatus: "ACTIVE" });
});

it("준비중인 틀을 기존 관리그룹에 추가할 수 있고 저장 실패 시 원래 상태가 유지된다", async () => {
  const store = useGardenStore.getState();
  const sheet = await store.createGroup(["bed_1_1"], "2026-12-06");
  await store.setBedPreparation("bed_1_2", true);
  repository.save.mockRejectedValueOnce(new Error("저장 실패"));
  await expect(store.addBedsToGroup(sheet.managementGroupId, ["bed_1_2"])).rejects.toThrow("저장 실패");
  expect(useGardenStore.getState().data?.beds.find((bed) => bed.id === "bed_1_2")?.status).toBe("PREPARING");
  await store.addBedsToGroup(sheet.managementGroupId, ["bed_1_2"]);
  expect(useGardenStore.getState().data?.statusHistories.at(-1)).toMatchObject({ previousStatus: "PREPARING", newStatus: "ACTIVE" });
  await expect(store.setBedPreparation("bed_1_2", true)).rejects.toThrow("휴경 또는 준비중인 틀만");
});
