#!/usr/bin/env python3
"""Refresh contribution statuses from GitHub (via `gh`) and write CONTRIBUTIONS.md + dashboard.html.

Usage: python3 tools/contrib.py        (run from anywhere; needs `gh auth login`)
PUBLIC=1 leaves out docs notes; GH_LOGIN sets the login when `gh api user` is unavailable.
Edit contributions.json to add or remove tracked items.
"""

import base64
import html
import json
import os
import urllib.request
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STEPS = ["Opened", "Checks", "Review", "Approved", "Merged"]
COLUMNS = ["To do", "In progress", "In review", "Done", "Closed"]


def gh(path):
    out = subprocess.run(["gh", "api", path], capture_output=True, text=True)
    if out.returncode:
        raise RuntimeError(f"gh api {path}: {out.stderr.strip()}")
    return json.loads(out.stdout)


def last_comment(repo, number, me, seen=""):
    comments = gh(f"repos/{repo}/issues/{number}/comments?per_page=100")
    mine = [c for c in comments if c["user"]["login"] == me]
    since = max(mine[-1]["created_at"] if mine else "", seen)  # seen: replies already handled
    others = [c for c in comments if c["user"]["login"] != me and not c["user"]["login"].endswith("[bot]")
              and c["user"]["type"] != "Bot" and c["created_at"] > since]
    return comments, others


def status_of(item, me):
    repo, n = item["repo"], item["number"]
    comments, replies = last_comment(repo, n, me, item.get("seen", ""))
    info = {"url": f"https://github.com/{repo}/{'pull' if item['kind'] == 'pr' else 'issues'}/{n}",
            "comments": len(comments), "replies": [r["user"]["login"] for r in replies]}
    events = [{"at": c["created_at"], "who": c["user"]["login"], "mine": c["user"]["login"] == me,
               "what": "commented", "ref": f"{repo}#{n}"} for c in comments
              if not c["user"]["login"].endswith("[bot]") and c["user"]["type"] != "Bot"]
    info["events"] = events
    if item["kind"] == "issue":
        issue = gh(f"repos/{repo}/issues/{n}")
        info["updated"] = issue["updated_at"]
        if issue["state"] == "closed":
            info.update(status="Closed", tone="done", step=None)
        elif replies:
            info.update(status="Reply received", tone="you", step=None, reply_at=replies[-1]["created_at"])
        else:
            info.update(status="Waiting for maintainers", tone="wait", step=None)
        info["column"] = "Done" if issue["state"] == "closed" else item.get("board", "To do")
        return info

    pr = gh(f"repos/{repo}/pulls/{n}")
    reviews = gh(f"repos/{repo}/pulls/{n}/reviews")
    info["updated"], info["opened"] = pr["updated_at"], pr["created_at"]
    events.append({"at": pr["created_at"], "who": pr["user"]["login"], "mine": pr["user"]["login"] == me,
                   "what": "opened the pull request", "ref": f"{repo}#{n}"})
    events += [{"at": r["submitted_at"], "who": r["user"]["login"], "mine": False,
                "what": {"APPROVED": "approved", "CHANGES_REQUESTED": "requested changes"}.get(r["state"], "reviewed"),
                "ref": f"{repo}#{n}"} for r in reviews if r.get("submitted_at")]
    if pr["merged_at"]:
        events.append({"at": pr["merged_at"], "who": (pr.get("merged_by") or {}).get("login", ""), "mine": False,
                       "what": "merged", "ref": f"{repo}#{n}"})
    latest = {}
    for r in reviews:  # keep each reviewer's latest decisive review
        if r["state"] in ("APPROVED", "CHANGES_REQUESTED"):
            latest[r["user"]["login"]] = r["state"]
    approvals = sum(1 for s in latest.values() if s == "APPROVED")
    changes = any(s == "CHANGES_REQUESTED" for s in latest.values())
    runs = gh(f"repos/{repo}/commits/{pr['head']['sha']}/check-runs")["check_runs"]
    failed = [r["name"] for r in runs if r["conclusion"] in ("failure", "timed_out", "cancelled")]
    pending = [r["name"] for r in runs if r["status"] != "completed"]
    info.update(approvals=approvals, failed=failed, pending=pending,
                checks=f"{sum(r['conclusion'] == 'success' for r in runs)}/{len(runs)} passed" if runs else "none")
    if pr["merged_at"]:
        info.update(status="Merged", tone="win", step=4)
    elif pr["state"] == "closed":
        info.update(status="Closed", tone="done", step=None)
    elif changes:
        info.update(status="Changes requested", tone="you", step=2)
    elif failed:
        info.update(status="Checks failing", tone="you", step=1)
    elif replies:
        info.update(status="Reply received", tone="you", step=2)
    elif approvals:
        info.update(status=f"Approved ({approvals}/2)", tone="good", step=3)
    elif pr["draft"]:
        info.update(status="Draft", tone="wait", step=0)
    else:
        info.update(status="In review", tone="wait", step=2 if not pending else 1)
    # board column, Jira-style: changes requested or failing checks send a PR back to In progress
    info["column"] = {"Merged": "Done", "Closed": "Closed", "Changes requested": "In progress",
                      "Checks failing": "In progress", "Draft": "In progress"}.get(info["status"], "In review")
    return info


def load_doc(item):
    """docs/<repo-name>-<number>.md -> {section: html}. Supports ## headings, - bullets, `code`."""
    path = ROOT / "docs" / f"{item['repo'].split('/')[-1]}-{item['number']}.md"
    if not path.exists():
        return {}
    sections, name, buf = {}, None, []

    def inline(t):
        return re.sub(r"`([^`]+)`", r"<code>\1</code>", html.escape(t))

    def flush():
        if name is None:
            return
        out, para, bullets = [], [], []
        for line in buf + [""]:
            if line.startswith("- "):
                if para: out.append("<p>" + inline(" ".join(para)) + "</p>"); para = []
                bullets.append(line[2:].strip())
            elif line.startswith("  ") and bullets:
                bullets[-1] += " " + line.strip()
            elif line.strip():
                if bullets: out.append("<ul>" + "".join(f"<li>{inline(b)}</li>" for b in bullets) + "</ul>"); bullets = []
                para.append(line.strip())
            else:
                if bullets: out.append("<ul>" + "".join(f"<li>{inline(b)}</li>" for b in bullets) + "</ul>"); bullets = []
                if para: out.append("<p>" + inline(" ".join(para)) + "</p>"); para = []
        sections[name] = "".join(out)

    for line in path.read_text().splitlines():
        if line.startswith("## "):
            flush(); name, buf = line[3:].strip(), []
        else:
            buf.append(line)
    flush()
    return sections


def company(org):
    """Name and logo (as a data URI, so it shows where remote images are blocked) for a repo owner."""
    try:
        info = gh(f"users/{org}")
    except RuntimeError as e:
        print(e, file=sys.stderr)
        return {"name": org, "logo": ""}
    logo = ""
    try:
        url = info["avatar_url"] + ("&" if "?" in info["avatar_url"] else "?") + "s=128"
        with urllib.request.urlopen(url, timeout=15) as r:
            logo = f"data:{r.headers.get_content_type()};base64,{base64.b64encode(r.read()).decode()}"
    except OSError as e:
        print(f"logo for {org}: {e}", file=sys.stderr)
    return {"name": info.get("name") or org, "logo": logo, "url": info.get("html_url") or f"https://github.com/{org}",
            "about": info.get("description") or info.get("bio") or "", "site": info.get("blog") or "",
            "since": (info.get("created_at") or "")[:4]}


def write_markdown(rows, stamp):
    lines = ["# Contributions", "", f"Last refreshed: {stamp} (run `python3 tools/contrib.py`)", "",
             "| Item | Title | Column | Status | Started | Notes |", "|---|---|---|---|---|---|"]
    for it, st in rows:
        extra = f"; replies from {', '.join(st['replies'])}" if st["replies"] else ""
        lines.append(f"| [{it['repo']}#{it['number']}]({st['url']}) | {it['title']} | {st.get('column', '')} | **{st['status']}**{extra} "
                     f"| {it['started']} | {it.get('note', '')} |")
    (ROOT / "CONTRIBUTIONS.md").write_text("\n".join(lines) + "\n")


O_F = [" OOO  FFFFF", "O   O F    ", "O   O F    ", "O   O FFFF ", "O   O F    ", "O   O F    ", " OOO  F    "]
C_DOT = [" CCC ", "C   C", "C    ", "C    ", "C    ", "C   C", " CCC "]


def mark_svg(tile, dots, attrs='aria-hidden="true"', grid=O_F, size=16):
    px, py = (size - len(grid[0])) / 2, (size - len(grid)) / 2
    circles = "".join(f'<circle cx="{x + .5}" cy="{y + .5}" r=".43"/>' for y, row in enumerate(grid) for x, c in enumerate(row) if c != " ")
    return (f'<svg {attrs} viewBox="{-px:g} {-py:g} {size} {size}">'
            f'<rect x="{-px:g}" y="{-py:g}" width="{size}" height="{size}" rx="{size * .22:g}" style="fill:{tile}"/>'
            f'<g style="fill:{dots}">{circles}</g></svg>')


def write_html(rows, stamp, me):
    public = bool(os.environ.get("PUBLIC"))
    data = [{**it, **st, "doc": {} if public else load_doc(it)} for it, st in rows]
    orgs = {o: company(o) for o in sorted({it["repo"].split("/")[0] for it, _ in rows})}
    payload = json.dumps({"public": public, "me": me, "orgs": orgs, "stamp": stamp, "generated": datetime.now(timezone.utc).isoformat(),
                          "steps": STEPS, "columns": COLUMNS, "items": data}).replace("</", "<\\/")
    page = (ROOT / "tools" / "dashboard_template.html").read_text().replace("/*DATA*/null", payload)
    icon = mark_svg("#dcf365", "#2c2c2e", 'xmlns="http://www.w3.org/2000/svg"', *((C_DOT, 11) if public else (O_F, 16)))
    icon = icon.replace('"', "'").replace("#", "%23")
    page = page.replace("<title>", f'<link rel="icon" href="data:image/svg+xml,{icon}">\n<title>', 1)
    (ROOT / "dashboard.html").write_text(page)


def main():
    items = json.loads((ROOT / "contributions.json").read_text())
    me = os.environ.get("GH_LOGIN") or gh("user")["login"]
    rows = []
    for it in items:
        try:
            rows.append((it, status_of(it, me)))
        except RuntimeError as e:  # keep going, but show the failure instead of hiding it
            rows.append((it, {"url": "", "status": "Unknown (fetch failed)", "tone": "you", "step": None,
                              "comments": 0, "replies": [], "events": [], "column": "To do", "updated": "",
                              "error": html.escape(str(e))}))
            print(e, file=sys.stderr)
    for it, st in rows:  # an issue reply answered by a tracked PR opened after it is not waiting on you
        if st.get("status") == "Reply received" and it["kind"] == "issue":
            ref = f"{it['repo']}#{it['number']}"
            pr = next((i for i, s in rows if i.get("issue") == ref and s.get("opened", "") > st["reply_at"]), None)
            if pr:
                st.update(status=f"Answered in PR #{pr['number']}", tone="wait", column="In review")
    stamp = datetime.now(timezone.utc).astimezone().strftime("%d %b %Y, %H:%M")
    write_markdown(rows, stamp)
    write_html(rows, stamp, me)
    for it, st in rows:
        print(f"{it['repo']}#{it['number']}: {st['status']}")


if __name__ == "__main__":
    main()
