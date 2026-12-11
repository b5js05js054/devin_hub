"""Exercise the relocated Office payload with its own isolated interpreter."""

import csv
import importlib.metadata
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time


def run_interpreter_check(label, command, deadline):
    """Run one required check against the shared monotonic deadline."""
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise RuntimeError(f"primary runtime smoke: budget exhausted before {label}")
    print(f"primary runtime smoke: {label} (remaining {remaining:.0f}s)", flush=True)
    try:
        subprocess.run(command, check=True, timeout=remaining)
    except subprocess.TimeoutExpired as error:
        raise RuntimeError(
            f"primary runtime smoke: {label} exceeded the check budget; "
            "inspect the child output or increase DSH_PRIMARY_RUNTIME_SMOKE_TIMEOUT_MS"
        ) from error


def check_interpreters(deadline=None):
    """Exercise command aliases, child execution and a pip-enabled virtual environment."""
    if deadline is None:
        deadline = time.monotonic() + 600
    executable = Path(sys.executable)
    names = [executable.name] if sys.platform == "win32" else ["python", "python3", f"python{sys.version_info.major}.{sys.version_info.minor}"]
    for name in names:
        interpreter = executable.with_name(name)
        run_interpreter_check(f"interpreter alias {name}", [
            str(interpreter), "-I", "-B", "-c",
            "import subprocess, sys; from pathlib import Path; "
            "assert Path(sys.executable) == Path(sys.argv[1]); "
            "subprocess.run([sys.executable, '-I', '-B', '-c', 'import ssl, sqlite3, ctypes'], check=True, timeout=float(sys.argv[2]))",
            str(interpreter), str(max(0.001, deadline - time.monotonic())),
        ], deadline)
    with tempfile.TemporaryDirectory(prefix="dsh python venv ") as directory:
        environment = Path(directory) / "environment"
        run_interpreter_check("create pip-enabled virtual environment", [
            str(executable.with_name(names[0])), "-I", "-B", "-m", "venv", str(environment)
        ], deadline)
        python = environment / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
        run_interpreter_check("virtual environment isolation", [
            str(python), "-I", "-B", "-c", "import sys; assert sys.prefix != sys.base_prefix"
        ], deadline)
        run_interpreter_check("virtual environment pip check", [str(python), "-I", "-B", "-m", "pip", "check"], deadline)


def main():
    """Check installed versions and read back editable Office documents."""
    timeout_ms = int(sys.argv[3]) if len(sys.argv) > 3 else 600_000
    if not 1 <= timeout_ms <= 3_600_000:
        raise ValueError("primary runtime smoke timeout must be from 1 to 3600000 milliseconds")
    deadline = time.monotonic() + timeout_ms / 1000
    assert sys.version_info[:3] == tuple(map(int, sys.argv[2].split("."))), sys.version
    check_interpreters(deadline)
    print("primary runtime smoke: Office imports and document round trips", flush=True)
    import numpy
    # NumPy testing helpers require this native extension even without upstream test directories.
    import numpy._core._multiarray_tests
    import pandas
    from docx import Document
    from docx.shared import Inches as DocxInches
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Font
    from PIL import Image
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.enum.chart import XL_CHART_TYPE
    from pptx.util import Inches
    versions = json.loads(sys.argv[1])
    # Only pip belongs to the interpreter baseline; all other distributions must be declared.
    # Each target's native release-host smoke must confirm this baseline.
    expected_names = {re.sub(r"[-_.]+", "-", name).lower() for name in versions} | {"pip"}
    installed_names = {
        re.sub(r"[-_.]+", "-", distribution.metadata["Name"]).lower()
        for distribution in importlib.metadata.distributions()
    }
    assert installed_names == expected_names, {"unexpected": sorted(installed_names - expected_names), "missing": sorted(expected_names - installed_names)}
    for name, expected in versions.items():
        actual = importlib.metadata.version(name)
        assert actual == expected, (name, actual, expected)
    assert numpy.arange(4).sum() == 6
    assert pandas.DataFrame({"n": [1, 2]}).n.sum() == 3
    numpy.testing.assert_allclose(numpy.arange(4), [0, 1, 2, 3])
    pandas.testing.assert_frame_equal(pandas.DataFrame({"n": [1, 2]}), pandas.DataFrame({"n": [1, 2]}))
    for library in (numpy, pandas):
        root = Path(library.__file__).parent
        assert not any(path.is_dir() for path in root.rglob("tests")), root
        distribution = importlib.metadata.distribution(library.__name__)
        record = distribution.read_text("RECORD")
        assert record, library.__name__
        for file, _hash, _size in csv.reader(io.StringIO(record)):
            assert distribution.locate_file(file).is_file(), file

    with tempfile.TemporaryDirectory(prefix="dsh-office-smoke-") as directory:
        root = Path(directory)
        image = root / "chart.png"
        Image.new("RGB", (80, 40), "#2878bc").save(image)
        with Image.open(image) as restored:
            assert restored.size == (80, 40)

        document = Document()
        document.add_heading("Office 文档", 0)
        document.add_paragraph("Editable text")
        document.add_table(rows=2, cols=2).cell(1, 1).text = "42"
        document.add_picture(str(image), width=DocxInches(1))
        document.save(root / "document.docx")
        reopened_document = Document(root / "document.docx")
        assert reopened_document.tables[0].cell(1, 1).text == "42"
        assert reopened_document.paragraphs[0].text == "Office 文档"

        presentation = Presentation()
        slide = presentation.slides.add_slide(presentation.slide_layouts[6])
        slide.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)).text = "Office 演示"
        slide.shapes.add_picture(str(image), Inches(1), Inches(2))
        chart_data = CategoryChartData()
        chart_data.categories = ["A", "B"]
        chart_data.add_series("Values", [2, 4])
        slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(3), Inches(2), Inches(4), Inches(3), chart_data)
        presentation.save(root / "presentation.pptx")
        reopened_presentation = Presentation(root / "presentation.pptx")
        assert len(reopened_presentation.slides) == 1
        chart = next(shape.chart for shape in reopened_presentation.slides[0].shapes if shape.has_chart)
        assert list(chart.series[0].values) == [2.0, 4.0]

        workbook = Workbook()
        sheet = workbook.active
        sheet.append(["Value", "Formula"])
        sheet.append([42, "=A2*2"])
        sheet["A1"].font = Font(bold=True)
        workbook.save(root / "workbook.xlsx")
        reopened_workbook = load_workbook(root / "workbook.xlsx")
        try:
            assert reopened_workbook.active["A2"].value == 42
            assert reopened_workbook.active["B2"].value == "=A2*2"
            assert reopened_workbook.active["A1"].font.bold
        finally:
            reopened_workbook.close()
        assert pandas.read_excel(root / "workbook.xlsx")["Value"].iloc[0] == 42
    print("Office runtime versions and document round trips passed.")


if __name__ == "__main__":
    main()
