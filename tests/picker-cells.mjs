#!/usr/bin/env node
// Print picker cell centers as JSON for a given work area, so Python drivers
// use the exact same geometry SnapModel.pickerCells produces.
// usage: node picker-cells.mjs <ax> <ay> <aw> <ah> <pickerW> <pickerH> <topMargin>
import fs from "node:fs"; import vm from "node:vm"; import path from "node:path"; import { fileURLToPath } from "node:url"
const here = path.dirname(fileURLToPath(import.meta.url))
const src = fs.readFileSync(path.join(here, "..", "SnapModel.js"), "utf8").replace(/^\.pragma library\s*$/m, "")
const c = {}; vm.createContext(c); vm.runInContext(src, c)
const [ax, ay, aw, ah, pw, ph, top] = process.argv.slice(2).map(Number)
const box = { x: ax + Math.round((aw - pw) / 2), y: ay + top, width: pw, height: ph }
const cells = c.pickerCells(box).map(k => ({ zone: k.zone, layout: k.layout, cx: k.x + k.width / 2, cy: k.y + k.height / 2 }))
console.log(JSON.stringify({ box, cells }))
