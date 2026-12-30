// Reads a CSV, Excel (.xlsx) or Word (.docx) file in the browser and turns it into
// an array of plain row objects like { _line, name, email, password, rollNo, semester }.
//
// All three formats are first turned into the same thing - a grid (array of rows,
// each an array of cells) - and then go through ONE shared step that finds the
// header row, matches column names and builds the objects. The heavy libraries are
// loaded with dynamic import() so they are only downloaded when someone uploads
// that kind of file.

export const MAX_IMPORT_ROWS = 50; // keep in sync with MAX_BULK_ROWS in userController.js
const MAX_FILE_BYTES = 2 * 1024 * 1024;

// Column names people actually type -> the field name the backend expects.
// Headers are lower-cased and stripped of spaces/punctuation first, so "Roll No",
// "roll_no" and "ROLLNO" all match.
const HEADER_ALIASES = {
  name: "name", fullname: "name", studentname: "name", teachername: "name",
  email: "email", emailid: "email", emailaddress: "email",
  password: "password", temporarypassword: "password", temppassword: "password",
  rollno: "rollNo", rollnumber: "rollNo", roll: "rollNo",
  semester: "semester", sem: "semester",
};

const normalizeHeader = (h) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const cellToString = (v) => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
};

function gridToRows(grid, requiredFields) {
  const headerIdx = grid.findIndex((r) => r.some((c) => cellToString(c) !== ""));
  if (headerIdx === -1) throw new Error("The file is empty.");

  const headerCells = grid[headerIdx];
  const fieldByColumn = headerCells.map((c) => HEADER_ALIASES[normalizeHeader(c)] || null);

  const missing = requiredFields.filter((f) => !fieldByColumn.includes(f));
  if (missing.length > 0) {
    const found = headerCells.map(cellToString).filter(Boolean).join(", ") || "none";
    throw new Error(`Missing required column(s): ${missing.join(", ")}. Columns found in your file: ${found}.`);
  }

  const rows = [];
  for (let i = headerIdx + 1; i < grid.length; i++) {
    const cells = grid[i];
    if (!cells.some((c) => cellToString(c) !== "")) continue; // skip blank rows

    // _line is the row's real line number in the file, so errors can point at it.
    const row = { _line: i + 1 };
    fieldByColumn.forEach((field, col) => {
      if (field && row[field] === undefined) row[field] = cellToString(cells[col]);
    });
    rows.push(row);
  }

  if (rows.length === 0) throw new Error("No data rows found under the header row.");
  if (rows.length > MAX_IMPORT_ROWS) {
    throw new Error(`This file has ${rows.length} rows. The limit is ${MAX_IMPORT_ROWS} per import - please split it into smaller files.`);
  }
  return rows;
}

async function readCsv(file) {
  const { default: Papa } = await import("papaparse");
  // Blank lines are kept here on purpose, so line numbers stay true to the file.
  return Papa.parse(await file.text(), { skipEmptyLines: false }).data;
}

async function readXlsx(file) {
  const { readSheet } = await import("read-excel-file/universal");
  try {
    return await readSheet(file); // first sheet only
  } catch {
    throw new Error("Could not read this Excel file. Make sure it is a valid .xlsx file.");
  }
}

async function readDocx(file) {
  const mammoth = (await import("mammoth/mammoth.browser.min.js")).default;
  let html;
  try {
    ({ value: html } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }));
  } catch {
    throw new Error("Could not read this Word file. Make sure it is a valid .docx file.");
  }
  const table = new DOMParser().parseFromString(html, "text/html").querySelector("table");
  if (!table) throw new Error("No table found in this Word file. Put the data in a table with a header row.");
  return [...table.querySelectorAll("tr")].map((tr) =>
    [...tr.querySelectorAll("th,td")].map((td) => td.textContent)
  );
}

export async function parseImportFile(file, requiredFields) {
  if (file.size > MAX_FILE_BYTES) throw new Error("File is too large (limit 2 MB).");

  const ext = file.name.includes(".") ? file.name.split(".").pop().toLowerCase() : "";
  let grid;
  if (ext === "csv") grid = await readCsv(file);
  else if (ext === "xlsx") grid = await readXlsx(file);
  else if (ext === "docx") grid = await readDocx(file);
  else if (ext === "xls" || ext === "doc") {
    throw new Error(`Old .${ext} files are not supported. Open it and use Save As -> .${ext}x (or CSV).`);
  } else {
    throw new Error("Unsupported file type. Use a .csv, .xlsx or .docx file.");
  }
  return gridToRows(grid, requiredFields);
}
