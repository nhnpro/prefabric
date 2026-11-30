import { describe, expect, it } from "vitest";
import { shownValue } from "./values";

describe("pythonShownValue", () => {
  it("summarizes Pandas DataFrame dimensions and columns", () => {
    const df = "   a  b\n0  1  2\n1  3  4\n\n[2 rows x 2 columns]";
    expect(shownValue(df, "pandas.core.frame.DataFrame")).toEqual({
      label: "{DataFrame}",
      text: "2 × 2 [a, b]",
    });
    expect(shownValue("Empty DataFrame\nColumns: [x, y]\nIndex: []", "DataFrame")).toEqual({
      label: "{DataFrame}",
      text: "0 × [x, y]",
    });
  });

  it("summarizes Pandas Series metadata", () => {
    const s = "0    10\n1    20\nName: score, Length: 2, dtype: int64";
    expect(shownValue(s, "pandas.core.series.Series")).toEqual({
      label: "{Series}",
      text: "score (2,) int64",
    });
  });

  it("summarizes NumPy ndarray shape and dtype", () => {
    expect(shownValue("<ndarray shape=(3, 4) dtype=float64>", "numpy.ndarray")).toEqual({
      label: "{ndarray}",
      text: "(3, 4) float64",
    });
    expect(shownValue("array([[1, 2],\n       [3, 4]])", "ndarray")).toEqual({
      label: "{ndarray}",
      text: "[[1, 2], [3, 4]]",
    });
  });

  it("summarizes PyTorch Tensor metadata", () => {
    expect(shownValue("tensor([[1., 2.]], device='cuda:0', dtype=torch.float16)", "torch.Tensor")).toEqual({
      label: "{Tensor}",
      text: "float16 cuda:0",
    });
    expect(shownValue("Tensor(torch.Size([2, 3]), dtype=torch.float32)", "torch.Tensor")).toEqual({
      label: "{Tensor}",
      text: "(2, 3) float32",
    });
  });

  it("summarizes Polars DataFrame and Series", () => {
    expect(shownValue("shape: (100, 4)\n┌───┐", "polars.dataframe.frame.DataFrame")).toEqual({
      label: "{DataFrame}",
      text: "(100, 4)",
    });
    expect(shownValue("shape: (10,)\nSeries: 'id' [i64]\n[\n1\n]", "polars.series.series.Series")).toEqual({
      label: "{Series}",
      text: "'id' (10,) [i64]",
    });
  });

  it("formats pathlib.Path concisely", () => {
    expect(shownValue("PosixPath('/tmp/app.py')", "pathlib.PosixPath")).toEqual({
      label: "{PosixPath}",
      text: "'/tmp/app.py'",
    });
  });
});
