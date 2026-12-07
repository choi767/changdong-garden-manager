import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import Layout from "../components/layout/Layout";
import { createInitialData } from "../domain/services/seedData";
import PreparationWorkPage from "../pages/PreparationWorkPage/PreparationWorkPage";
import { useGardenStore } from "../stores/gardenStore";

afterEach(cleanup);

function PreparationRoute() {
  return <><output>{useLocation().pathname}</output><PreparationWorkPage /></>;
}

it("준비작업 입력과 틀 선택을 유지하며 같은 창에서 다른 존 지도를 보여 준다", () => {
  const data = createInitialData();
  data.beds.find((bed) => bed.id === "bed_3_16")!.status = "PREPARING";
  useGardenStore.setState({ data, loading: false, loadError: null, notice: null });
  render(<MemoryRouter initialEntries={["/preparation"]}>
    <Routes><Route element={<Layout />}>
      <Route path="/preparation" element={<PreparationRoute />} />
    </Route></Routes>
  </MemoryRouter>);

  const bed = screen.getByRole("checkbox", { name: "3-16" });
  const note = screen.getByLabelText("작업내용");
  fireEvent.click(bed);
  fireEvent.change(note, { target: { value: "작성 중인 작업" } });
  fireEvent.click(within(screen.getByRole("navigation")).getByRole("button", { name: "지도" }));

  const popup = within(screen.getByRole("dialog", { name: "지도" }));
  fireEvent.click(popup.getByRole("button", { name: "Zone 3" }));
  const zone3 = popup.getByRole("region", { name: "Zone 3 틀 번호 지도" });
  expect(within(zone3).getByText("18", { exact: true })).toBeVisible();
  expect(popup.getByRole("button", { name: "Zone 1" })).toBeVisible();
  expect(screen.getByText("/preparation")).toBeInTheDocument();
  expect(bed).toBeChecked();
  expect(note).toHaveValue("작성 중인 작업");

  fireEvent.click(popup.getByRole("button", { name: "끄기" }));
  expect(screen.queryByRole("dialog", { name: "지도" })).not.toBeInTheDocument();
  expect(bed).toBeChecked();
  expect(note).toHaveValue("작성 중인 작업");
});
