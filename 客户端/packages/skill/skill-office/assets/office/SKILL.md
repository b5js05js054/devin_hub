---
name: office
description: Create, read, edit, and validate Word, PowerPoint, and Excel files; render Office files and PDFs; convert or recalculate. Load first to enable document_render, document_convert, document_recalculate.
---

# Office tasks

`document_render`, `document_convert`, and `document_recalculate` become available on the next step; if one is missing later, load `office` again. Render images are returned directly for inspection. Copy each converted or recalculated temporary file to its final workspace destination promptly; these tools never replace the input.

- python-docx, python-pptx, and openpyxl cannot open legacy `.doc`, `.ppt`, or `.xls` files; convert them with `document_convert` first.
- Word: change text inside runs; assigning `paragraph.text` drops the paragraph's run formatting. Chinese, Japanese, and Korean text needs a `w:eastAsia` font in addition to `run.font.name`.
- PowerPoint: python-pptx cannot measure whether text fits its box; render changed slides to check overflow and overlap.
- Excel: openpyxl writes formulas without calculated values; use `document_recalculate` when results must show. Writing a pandas DataFrame over an existing workbook drops its other sheets, formulas, and formatting.

Keep the original file unless the user asks to replace it. Honor an explicit request to skip visual inspection. Reopen saved documents with the authoring library to verify requested content and preservation; rendered images check appearance, not formula correctness.

Follow an explicit user or applicable AGENTS.md requirement for a Python environment. Otherwise call `load_workspace_dependencies` and run scripts with its Python executable and bundled python-docx, python-pptx, openpyxl, pandas, or XlsxWriter libraries. Do not install packages or search for a system Python for the default workflow. Report a missing library only when it prevents the requested operation.

Deliver verified final workspace files through the session's supported file-delivery tool when available, keeping those files in place. Do not deliver temporary inspection images unless requested.
