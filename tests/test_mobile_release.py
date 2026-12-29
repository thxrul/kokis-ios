"""Tests for mobile release packaging, SHA-256 verification, and CI workflow security."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PACKAGER = ROOT / "tools" / "package_mobile_release.py"
WORKFLOWS_DIR = ROOT / ".github" / "workflows"
VALID_COMMIT = "0123456789abcdef0123456789abcdef01234567"

UNTRUSTED_EXPRESSION_RE = re.compile(
    r"\$\{\{[^}]*\b("
    r"github\.event\.pull_request\.(title|body|head\.ref|head\.label)|"
    r"github\.event\.issue\.(title|body)|"
    r"github\.event\.comment\.body|"
    r"github\.event\.review\.body|"
    r"github\.event\.head_commit\.message|"
    r"github\.head_ref"
    r")\b[^}]*\}\}"
)
SECRET_EXPR_RE = re.compile(r"\$\{\{[^}]*\bsecrets\.[A-Za-z0-9_]+[^}]*\}\}")


def make_valid_zip(path: Path, entries: dict[str, bytes]) -> Path:
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in entries.items():
            zf.writestr(name, content)
    return path


def load_yaml_document(path: Path) -> dict:
    """Parse a YAML file with PyYAML if installed, else Ruby's stdlib YAML, else yq."""
    text = path.read_text(encoding="utf-8")

    try:
        import yaml  # type: ignore

        doc = yaml.safe_load(text)
        if isinstance(doc, dict) and True in doc and "on" not in doc:
            doc["on"] = doc.pop(True)
        return doc
    except ModuleNotFoundError:
        pass

    ruby = shutil.which("ruby")
    if ruby:
        proc = subprocess.run(
            [
                ruby,
                "-ryaml",
                "-rjson",
                "-e",
                "doc = YAML.safe_load(STDIN.read, permitted_classes: [], aliases: true); "
                "puts JSON.generate(doc)",
            ],
            input=text,
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise AssertionError(f"YAML parse failed for {path.name}: {proc.stderr}")
        doc = json.loads(proc.stdout)
        if isinstance(doc, dict) and "true" in doc and "on" not in doc:
            doc["on"] = doc.pop("true")
        return doc

    yq = shutil.which("yq")
    if yq:
        proc = subprocess.run(
            [yq, ".", str(path)],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise AssertionError(f"yq YAML parse failed for {path.name}: {proc.stderr}")
        return json.loads(proc.stdout)

    raise AssertionError("No YAML parser available (install PyYAML, ruby, or yq)")


def run_packager(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(PACKAGER), *args],
        capture_output=True,
        text=True,
        check=False,
    )


class MobileReleasePackagerTests(unittest.TestCase):
    def test_refuses_unsigned_release_without_preview_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            apk = make_valid_zip(
                root / "app-release.apk",
                {"AndroidManifest.xml": b"<manifest/>", "classes.dex": b"dex\n035\x00"},
            )
            out_dir = root / "out"

            proc = run_packager(
                "--platform",
                "android",
                "--version",
                "0.1.0",
                "--commit",
                VALID_COMMIT,
                "--out",
                str(out_dir),
                str(apk),
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("unsigned", proc.stderr.lower())
            self.assertFalse(out_dir.exists())

            both = run_packager(
                "--platform",
                "android",
                "--version",
                "0.1.0",
                "--commit",
                VALID_COMMIT,
                "--out",
                str(out_dir),
                "--signed",
                "--allow-unsigned-preview",
                str(apk),
            )
            self.assertNotEqual(both.returncode, 0)
            self.assertFalse(out_dir.exists())

    def test_packages_signed_android_apk_and_aab_and_verifies(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            apk = make_valid_zip(
                root / "app-universal-release.apk",
                {
                    "AndroidManifest.xml": b"binary-manifest-bytes",
                    "META-INF/MANIFEST.MF": b"Manifest-Version: 1.0\n",
                },
            )
            aab = make_valid_zip(
                root / "app-universal-release.aab",
                {
                    "BundleConfig.pb": b"bundle-config-bytes",
                    "base/manifest/AndroidManifest.xml": b"base-manifest",
                },
            )
            out_dir = root / "dist-android"

            proc = run_packager(
                "--platform",
                "android",
                "--version",
                "0.2.0",
                "--commit",
                VALID_COMMIT,
                "--out",
                str(out_dir),
                "--signed",
                str(apk),
                str(aab),
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)

            expected_apk = "KokisMobile-0.2.0-android-app-universal-release.apk"
            expected_aab = "KokisMobile-0.2.0-android-app-universal-release.aab"
            self.assertTrue((out_dir / expected_apk).is_file())
            self.assertTrue((out_dir / expected_aab).is_file())
            self.assertTrue((out_dir / "BUILD_INFO.json").is_file())
            self.assertTrue((out_dir / "SHA256SUMS.txt").is_file())

            info = json.loads((out_dir / "BUILD_INFO.json").read_text(encoding="utf-8"))
            self.assertEqual(info["platform"], "android")
            self.assertEqual(info["version"], "0.2.0")
            self.assertEqual(info["source_commit"], VALID_COMMIT)
            self.assertTrue(info["signed"])
            self.assertFalse(info["preview_unsigned"])
            self.assertEqual([f["name"] for f in info["files"]], [expected_aab, expected_apk])
            for entry in info["files"]:
                artifact_bytes = (out_dir / entry["name"]).read_bytes()
                self.assertEqual(entry["size_bytes"], len(artifact_bytes))
                self.assertEqual(entry["sha256"], hashlib.sha256(artifact_bytes).hexdigest())

            sums_lines = (out_dir / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
            recorded_names = [line.split("  ", 1)[1] for line in sums_lines]
            self.assertEqual(
                recorded_names,
                sorted(["BUILD_INFO.json", expected_aab, expected_apk]),
            )

            verify_proc = run_packager("--verify", str(out_dir))
            self.assertEqual(verify_proc.returncode, 0, verify_proc.stderr)
            self.assertIn("VERIFIED", verify_proc.stdout)

    def test_packages_unsigned_ios_preview_and_preserves_existing_prefix(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            prefixed = make_valid_zip(
                root / "KokisMobile-0.3.0-beta.1-ios-sim.zip",
                {"Kokis Mobile.app/Info.plist": b"<plist/>"},
            )
            unprefixed = make_valid_zip(
                root / "KokisMobile-ios-sim.zip",
                {"Kokis Mobile.app/Info.plist": b"<plist/>"},
            )
            out_dir = root / "dist-ios"

            proc = run_packager(
                "--platform",
                "ios",
                "--version",
                "0.3.0-beta.1",
                "--commit",
                VALID_COMMIT,
                "--out",
                str(out_dir),
                "--allow-unsigned-preview",
                str(prefixed),
                str(unprefixed),
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)

            info = json.loads((out_dir / "BUILD_INFO.json").read_text(encoding="utf-8"))
            self.assertEqual(info["platform"], "ios")
            self.assertFalse(info["signed"])
            self.assertTrue(info["preview_unsigned"])
            self.assertEqual(
                [f["name"] for f in info["files"]],
                [
                    "KokisMobile-0.3.0-beta.1-ios-KokisMobile-ios-sim.zip",
                    "KokisMobile-0.3.0-beta.1-ios-sim.zip",
                ],
            )

            verify_proc = run_packager("--verify", str(out_dir))
            self.assertEqual(verify_proc.returncode, 0, verify_proc.stderr)

    def test_rejects_corrupted_non_zip_artifacts_and_invalid_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            fake_apk = root / "fake.apk"
            fake_apk.write_bytes(b"definitely not a zip file")

            fake_ipa = root / "fake.ipa"
            fake_ipa.write_bytes(b"plain text disguised as ipa")

            empty_apk = root / "empty.apk"
            empty_apk.write_bytes(b"")

            eocd_only_apk = root / "eocd-only.apk"
            with zipfile.ZipFile(eocd_only_apk, "w"):
                pass  # Empty zip starts with PK\x05\x06, not PK\x03\x04

            corrupt_crc_apk = root / "corrupt-crc.apk"
            make_valid_zip(
                corrupt_crc_apk,
                {"AndroidManifest.xml": b"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" * 4},
            )
            raw = bytearray(corrupt_crc_apk.read_bytes())
            # Flip a byte inside the compressed payload right after the local header.
            payload_offset = raw.find(b"AndroidManifest.xml") + len(b"AndroidManifest.xml") + 2
            raw[payload_offset] ^= 0xFF
            corrupt_crc_apk.write_bytes(bytes(raw))

            wrong_ext = make_valid_zip(root / "not-mobile.exe", {"a.txt": b"hi"})
            traversal_name = make_valid_zip(root / "bad..name.apk", {"a.txt": b"hi"})
            valid_apk = make_valid_zip(root / "good.apk", {"AndroidManifest.xml": b"ok"})

            bad_artifact_cases = [
                ("non-zip apk", fake_apk),
                ("non-zip ipa", fake_ipa),
                ("empty apk", empty_apk),
                ("eocd-only zip", eocd_only_apk),
                ("corrupt crc zip", corrupt_crc_apk),
                ("disallowed extension", wrong_ext),
                ("double-dot basename", traversal_name),
            ]
            for label, artifact in bad_artifact_cases:
                with self.subTest(case=label):
                    out_dir = root / f"out-{label.replace(' ', '-')}"
                    proc = run_packager(
                        "--platform",
                        "android",
                        "--version",
                        "0.1.0",
                        "--commit",
                        VALID_COMMIT,
                        "--out",
                        str(out_dir),
                        "--signed",
                        str(artifact),
                    )
                    self.assertNotEqual(proc.returncode, 0, f"Expected failure for {label}")
                    self.assertFalse(out_dir.exists())

            bad_commits = [
                "short",
                "A" * 40,
                "g" * 40,
                "0" * 39,
                "0" * 41,
            ]
            for bad_commit in bad_commits:
                with self.subTest(bad_commit=bad_commit):
                    out_dir = root / f"out-commit-{bad_commit[:8]}"
                    proc = run_packager(
                        "--platform",
                        "android",
                        "--version",
                        "0.1.0",
                        "--commit",
                        bad_commit,
                        "--out",
                        str(out_dir),
                        "--signed",
                        str(valid_apk),
                    )
                    self.assertNotEqual(proc.returncode, 0)
                    self.assertFalse(out_dir.exists())

            bad_versions = [
                "v0.1.0",
                "0.1",
                "1.0.0-bad/slash",
                "1.0.0-..evil",
                "1.0.0+meta",
                "",
            ]
            for bad_version in bad_versions:
                with self.subTest(bad_version=bad_version):
                    out_dir = root / f"out-ver-{abs(hash(bad_version))}"
                    proc = run_packager(
                        "--platform",
                        "android",
                        "--version",
                        bad_version,
                        "--commit",
                        VALID_COMMIT,
                        "--out",
                        str(out_dir),
                        "--signed",
                        str(valid_apk),
                    )
                    self.assertNotEqual(proc.returncode, 0)
                    self.assertFalse(out_dir.exists())

    def test_verify_fails_on_one_byte_tamper_missing_file_or_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            apk = make_valid_zip(
                root / "app-release.apk",
                {"AndroidManifest.xml": b"manifest-payload-1234567890"},
            )
            aab = make_valid_zip(
                root / "app-release.aab",
                {"BundleConfig.pb": b"bundle-payload-1234567890"},
            )
            out_dir = root / "dist"

            proc = run_packager(
                "--platform",
                "android",
                "--version",
                "1.0.0",
                "--commit",
                VALID_COMMIT,
                "--out",
                str(out_dir),
                "--signed",
                str(apk),
                str(aab),
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)

            packaged_apk = out_dir / "KokisMobile-1.0.0-android-app-release.apk"
            packaged_aab = out_dir / "KokisMobile-1.0.0-android-app-release.aab"
            original_apk_bytes = packaged_apk.read_bytes()
            original_aab_bytes = packaged_aab.read_bytes()
            original_info_bytes = (out_dir / "BUILD_INFO.json").read_bytes()
            original_sums_bytes = (out_dir / "SHA256SUMS.txt").read_bytes()

            # 1. Flip 1 byte in the packaged APK.
            tampered = bytearray(original_apk_bytes)
            tampered[-1] ^= 0x01
            packaged_apk.write_bytes(bytes(tampered))
            res = run_packager("--verify", str(out_dir))
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("checksum mismatch", res.stderr.lower())
            packaged_apk.write_bytes(original_apk_bytes)

            # 2. Tamper BUILD_INFO.json without updating SHA256SUMS.txt.
            (out_dir / "BUILD_INFO.json").write_bytes(original_info_bytes + b" ")
            res = run_packager("--verify", str(out_dir))
            self.assertNotEqual(res.returncode, 0)
            (out_dir / "BUILD_INFO.json").write_bytes(original_info_bytes)

            # 3. Delete one packaged artifact.
            packaged_aab.unlink()
            res = run_packager("--verify", str(out_dir))
            self.assertNotEqual(res.returncode, 0)
            packaged_aab.write_bytes(original_aab_bytes)

            # 4. Inject a path-traversal filename into SHA256SUMS.txt.
            (out_dir / "SHA256SUMS.txt").write_text(
                original_sums_bytes.decode("utf-8")
                + ("0" * 64)
                + "  ../escaped.apk\n",
                encoding="utf-8",
            )
            res = run_packager("--verify", str(out_dir))
            self.assertNotEqual(res.returncode, 0)
            (out_dir / "SHA256SUMS.txt").write_bytes(original_sums_bytes)

            # 5. Replace packaged APK with a symlink to outside file.
            outside_apk = root / "outside.apk"
            outside_apk.write_bytes(original_apk_bytes)
            packaged_apk.unlink()
            packaged_apk.symlink_to(outside_apk)
            res = run_packager("--verify", str(out_dir))
            self.assertNotEqual(res.returncode, 0)
            packaged_apk.unlink()
            packaged_apk.write_bytes(original_apk_bytes)

            # Sanity check: restored package passes verification again.
            res = run_packager("--verify", str(out_dir))
            self.assertEqual(res.returncode, 0, res.stderr)


class MobileWorkflowValidationTests(unittest.TestCase):
    WORKFLOW_SPECS = {
        "ci-verify.yml": {
            "expected_runner": "ubuntu-24.04",
            "expected_jobs": {"rust-host", "web-python-and-mobile-perf"},
            "required_scripts": [
                "tools/make_sample.py",
                "tools/bench_frontend.mjs",
                "tools/bench_mobile.mjs",
            ],
            "requires_always_cleanup": False,
        },
        "ios-build.yml": {
            "expected_runner": "macos-15-intel",
            "expected_jobs": {"ios-build"},
            "required_scripts": [
                "tools/configure_mobile_project.py --ios",
                "tools/package_mobile_release.py",
            ],
            "requires_always_cleanup": True,
        },
    }

    def test_all_three_workflows_parse_and_meet_security_and_structure_rules(self):
        for filename, spec in self.WORKFLOW_SPECS.items():
            wf_path = WORKFLOWS_DIR / filename
            with self.subTest(workflow=filename):
                self.assertTrue(wf_path.is_file(), f"Missing workflow: {wf_path}")
                raw_text = wf_path.read_text(encoding="utf-8")

                # Never interpolate untrusted PR/issue/comment metadata anywhere.
                self.assertIsNone(
                    UNTRUSTED_EXPRESSION_RE.search(raw_text),
                    f"Unsafe untrusted event interpolation found in {filename}",
                )

                doc = load_yaml_document(wf_path)
                self.assertIsInstance(doc, dict)
                self.assertIsInstance(doc.get("name"), str)
                self.assertIn("on", doc)
                self.assertIsInstance(doc["on"], dict)

                # Strict minimal read-only permissions.
                self.assertEqual(
                    doc.get("permissions"),
                    {"contents": "read"},
                    f"{filename} must declare minimal read-only contents permission",
                )

                # Concurrency group configured.
                concurrency = doc.get("concurrency")
                self.assertIsInstance(concurrency, dict)
                self.assertIn("group", concurrency)
                self.assertIn("cancel-in-progress", concurrency)

                jobs = doc.get("jobs")
                self.assertIsInstance(jobs, dict)
                self.assertEqual(set(jobs.keys()), spec["expected_jobs"])

                found_always_cleanup = False
                all_runs: list[str] = []

                for job_id, job in jobs.items():
                    self.assertEqual(job.get("runs-on"), spec["expected_runner"])
                    timeout = job.get("timeout-minutes")
                    self.assertIsInstance(timeout, int)
                    self.assertGreater(timeout, 0)
                    self.assertLessEqual(timeout, 60)

                    # No job-level elevated permissions.
                    self.assertNotIn("permissions", job)

                    steps = job.get("steps")
                    self.assertIsInstance(steps, list)
                    self.assertGreater(len(steps), 0)

                    saw_checkout = False
                    for step in steps:
                        uses = step.get("uses", "")
                        if isinstance(uses, str) and uses.startswith("actions/checkout@"):
                            saw_checkout = True
                            with_cfg = step.get("with", {})
                            self.assertIsInstance(with_cfg, dict)
                            self.assertIs(
                                with_cfg.get("persist-credentials"),
                                False,
                                f"{filename}:{job_id} checkout must disable persist-credentials",
                            )

                        run_body = step.get("run", "")
                        if isinstance(run_body, str) and run_body:
                            all_runs.append(run_body)
                            # Secrets must only be passed via step env:, never interpolated into run:.
                            self.assertIsNone(
                                SECRET_EXPR_RE.search(run_body),
                                f"{filename}:{job_id} interpolates secrets directly in run:",
                            )
                            self.assertIsNone(
                                UNTRUSTED_EXPRESSION_RE.search(run_body),
                                f"{filename}:{job_id} interpolates untrusted event data in run:",
                            )

                        step_if = str(step.get("if", ""))
                        step_name = str(step.get("name", "")).lower()
                        if "always()" in step_if and "clean" in step_name:
                            found_always_cleanup = True

                    self.assertTrue(saw_checkout, f"{filename}:{job_id} missing actions/checkout")

                joined_runs = "\n".join(all_runs)
                for expected_cmd in spec["required_scripts"]:
                    self.assertIn(
                        expected_cmd,
                        joined_runs,
                        f"{filename} missing expected script call: {expected_cmd}",
                    )

                if spec["requires_always_cleanup"]:
                    self.assertTrue(
                        found_always_cleanup,
                        f"{filename} must include an if: always() cleanup step for signing material",
                    )


if __name__ == "__main__":
    unittest.main()
