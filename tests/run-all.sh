#!/bin/sh
# Runs every check for the Helm port, the Purser, the Crow's Nest, the Galley and the Chartroom. Needs node, python3 with playwright, and Google Chrome.
set -e
cd "$(dirname "$0")/.."
export TZ=America/Los_Angeles
python3 tests/drive_engines.py
node tests/test-translate.js
node tests/test-plan.js
node tests/test-shifts.js
node tests/test-sheetapi.js
node tests/test-openwork.js
node tests/make-render-pairs.js > /tmp/pairs.json && python3 tests/render_check.py /tmp/pairs.json
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/page_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/save_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/napkin_check.py
python3 tests/house_cap_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/shifts_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/storage_check.py
node tests/test-purser.js
node tests/test-reconcile.js
node tests/test-rings.js
node tests/test-queue.js
node tests/test-tally.js
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/meds_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/tiers_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/practice_check.py
node tests/make-fake-sheet.js > /tmp/fake-sheet.json && python3 tests/editor_check.py
python3 tests/purser_check.py
python3 tests/reconcile_check.py
python3 tests/rings_check.py
python3 tests/queue_check.py
python3 tests/tally_check.py
node tests/test-crows-nest.js
node tests/test-horizon.js
python3 tests/crows_check.py
python3 tests/galley_check.py
node tests/test-pantry.js
python3 tests/pantry_check.py
node tests/test-chartroom.js
node tests/test-wish.js
python3 tests/chartroom_check.py
