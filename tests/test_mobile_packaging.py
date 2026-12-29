"""Verify Phase 5 mobile assets, manifests, tauri.conf.json, and project configurator."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET

from PIL import Image, ImageChops

REPO_ROOT = Path(__file__).resolve().parents[1]
TAURI_CONF = REPO_ROOT / "src-tauri" / "tauri.conf.json"
ANDROID_TEMPLATES = REPO_ROOT / "src-tauri" / "android-templates"
IOS_TEMPLATES = REPO_ROOT / "src-tauri" / "ios-templates"
GENERATE_ICONS_SCRIPT = REPO_ROOT / "tools" / "generate_mobile_icons.py"
CONFIGURE_SCRIPT = REPO_ROOT / "tools" / "configure_mobile_project.py"

ANDROID_NS = "http://schemas.android.com/apk/res/android"
TOOLS_NS = "http://schemas.android.com/tools"

ANDROID_DENSITIES = (
    ("mdpi", 48, 108),
    ("hdpi", 72, 162),
    ("xhdpi", 96, 216),
    ("xxhdpi", 144, 324),
    ("xxxhdpi", 192, 432),
)


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _snapshot_tree(root: Path) -> dict[str, str]:
    return {
        str(p.relative_to(root)): _sha256(p)
        for p in sorted(root.rglob("*"))
        if p.is_file()
    }


class MobileIconsTests(unittest.TestCase):
    @unittest.skipUnless(ANDROID_TEMPLATES.is_dir(), "Android templates live in thxrul/kokis-android")
    def test_android_adaptive_xmls_and_background_vector(self) -> None:
        res_dir = ANDROID_TEMPLATES / "res"

        bg_path = res_dir / "drawable" / "ic_launcher_background.xml"
        self.assertTrue(bg_path.is_file(), f"Missing {bg_path}")
        bg_text = bg_path.read_text(encoding="utf-8")
        bg_root = ET.fromstring(bg_text)
        self.assertEqual(bg_root.tag, "vector")
        self.assertIn("#1B1726", bg_text)
        self.assertIn("2E2547", bg_text)

        for name in ("ic_launcher.xml", "ic_launcher_round.xml"):
            xml_path = res_dir / "mipmap-anydpi-v26" / name
            self.assertTrue(xml_path.is_file(), f"Missing {xml_path}")
            root = ET.fromstring(xml_path.read_text(encoding="utf-8"))
            self.assertEqual(root.tag, "adaptive-icon")

            bg_el = root.find("background")
            fg_el = root.find("foreground")
            mono_el = root.find("monochrome")
            self.assertIsNotNone(bg_el)
            self.assertIsNotNone(fg_el)
            self.assertIsNotNone(mono_el)
            self.assertEqual(
                bg_el.get(f"{{{ANDROID_NS}}}drawable"),
                "@drawable/ic_launcher_background",
            )
            self.assertEqual(
                fg_el.get(f"{{{ANDROID_NS}}}drawable"),
                "@mipmap/ic_launcher_foreground",
            )
            self.assertEqual(
                mono_el.get(f"{{{ANDROID_NS}}}drawable"),
                "@mipmap/ic_launcher_monochrome",
            )

    @unittest.skipUnless(ANDROID_TEMPLATES.is_dir(), "Android templates live in thxrul/kokis-android")
    def test_android_density_pngs_dimensions_safe_zone_and_monochrome(self) -> None:
        res_dir = ANDROID_TEMPLATES / "res"
        for qualifier, legacy_px, adaptive_px in ANDROID_DENSITIES:
            mipmap_dir = res_dir / f"mipmap-{qualifier}"
            expected_files = {
                "ic_launcher.png": legacy_px,
                "ic_launcher_round.png": legacy_px,
                "ic_launcher_foreground.png": adaptive_px,
                "ic_launcher_monochrome.png": adaptive_px,
            }
            for filename, expected_px in expected_files.items():
                icon_path = mipmap_dir / filename
                self.assertTrue(icon_path.is_file(), f"Missing {icon_path}")
                with Image.open(icon_path) as img:
                    self.assertEqual(
                        img.size,
                        (expected_px, expected_px),
                        f"{icon_path} size mismatch",
                    )
                    self.assertEqual(img.mode, "RGBA", f"{icon_path} should be RGBA")

        # Verify adaptive foreground fits safely inside the inner 66% safe zone (66dp / 108dp).
        fg_xxxhdpi = res_dir / "mipmap-xxxhdpi" / "ic_launcher_foreground.png"
        with Image.open(fg_xxxhdpi) as img:
            w, h = img.size
            bbox = img.getbbox()
            self.assertIsNotNone(bbox)
            left, top, right, bottom = bbox
            self.assertLessEqual((right - left) / w, 0.66)
            self.assertLessEqual((bottom - top) / h, 0.66)
            cx, cy = (w - 1) / 2.0, (h - 1) / 2.0
            alpha = img.getchannel("A")
            max_r = max(
                math.hypot(x - cx, y - cy) / w
                for y in range(h)
                for x in range(w)
                if alpha.getpixel((x, y)) > 16
            )
            self.assertLessEqual(max_r, 33.0 / 108.0)

        # Verify monochrome layer is pure white silhouette + alpha mask.
        mono_hdpi = res_dir / "mipmap-hdpi" / "ic_launcher_monochrome.png"
        with Image.open(mono_hdpi) as img:
            pixel_iter = getattr(img, "get_flattened_data", img.getdata)
            rgba = list(pixel_iter())
            opaque_pixels = [px for px in rgba if px[3] > 0]
            self.assertGreater(len(opaque_pixels), 0)
            for r, g, b, _a in opaque_pixels:
                self.assertEqual((r, g, b), (255, 255, 255))

    def test_ios_appiconset_valid_opaque_rgb_and_complete_slots(self) -> None:
        xcassets_dir = IOS_TEMPLATES / "Assets.xcassets"
        root_contents = json.loads((xcassets_dir / "Contents.json").read_text(encoding="utf-8"))
        self.assertEqual(root_contents["info"]["author"], "xcode")

        appiconset_dir = xcassets_dir / "AppIcon.appiconset"
        contents_path = appiconset_dir / "Contents.json"
        self.assertTrue(contents_path.is_file(), f"Missing {contents_path}")
        contents = json.loads(contents_path.read_text(encoding="utf-8"))
        self.assertIn("images", contents)
        self.assertEqual(contents["info"], {"author": "xcode", "version": 1})

        seen_sizes: set[int] = set()
        seen_filenames: set[str] = set()
        for entry in contents["images"]:
            filename = entry["filename"]
            self.assertNotIn(filename, seen_filenames, f"Duplicate AppIcon filename: {filename}")
            seen_filenames.add(filename)

            pt_w, pt_h = (float(part) for part in entry["size"].split("x"))
            scale = int(entry["scale"].rstrip("x"))
            expected_w = int(round(pt_w * scale))
            expected_h = int(round(pt_h * scale))
            self.assertEqual(expected_w, expected_h)
            seen_sizes.add(expected_w)

            icon_path = appiconset_dir / filename
            self.assertTrue(icon_path.is_file(), f"Referenced iOS icon missing: {icon_path}")
            with Image.open(icon_path) as img:
                self.assertEqual(img.size, (expected_w, expected_h), f"{filename} dimensions")
                self.assertEqual(img.mode, "RGB", f"{filename} must be opaque RGB (no alpha)")
                self.assertNotIn("A", img.getbands(), f"{filename} must have zero alpha channel")
                self.assertNotIn("transparency", img.info, f"{filename} must have no tRNS chunk")
                self.assertEqual(img.getpixel((0, 0)), (0x1B, 0x17, 0x26))

        self.assertIn("AppIcon-1024.png", seen_filenames)
        required_sizes = {40, 58, 60, 76, 80, 87, 120, 152, 167, 180, 1024}
        self.assertTrue(
            required_sizes.issubset(seen_sizes),
            f"Missing required iOS icon sizes: {required_sizes - seen_sizes}",
        )

    def _assert_matches_template(self, generated: Path, template: Path, label: str) -> None:
        gen_files = {
            str(p.relative_to(generated)): p
            for p in sorted(generated.rglob("*"))
            if p.is_file()
        }
        tpl_files = {
            str(p.relative_to(template)): p
            for p in sorted(template.rglob("*"))
            if p.is_file()
        }
        self.assertEqual(set(gen_files.keys()), set(tpl_files.keys()), f"{label} file set drifted")
        for rel in sorted(gen_files.keys()):
            gen_path = gen_files[rel]
            tpl_path = tpl_files[rel]
            if gen_path.suffix.lower() != ".png":
                self.assertEqual(
                    gen_path.read_bytes(),
                    tpl_path.read_bytes(),
                    f"{label} non-PNG file drifted: {rel}",
                )
                continue
            with Image.open(gen_path) as gen_img, Image.open(tpl_path) as tpl_img:
                self.assertEqual(gen_img.size, tpl_img.size, f"{label} PNG size drifted: {rel}")
                self.assertEqual(gen_img.mode, tpl_img.mode, f"{label} PNG mode drifted: {rel}")
                diff = ImageChops.difference(gen_img, tpl_img)
                extrema = diff.getextrema()
                if extrema and isinstance(extrema[0], tuple):
                    max_diff = max(hi for _, hi in extrema)
                else:
                    max_diff = extrema[1] if extrema else 0
                self.assertLessEqual(
                    max_diff,
                    1,
                    f"{label} PNG pixel diff exceeded 1 LSB ({max_diff}): {rel}",
                )

    def test_icon_generator_is_deterministic(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            android_out_1 = tmp_path / "run1-android-res"
            ios_out_1 = tmp_path / "run1-Assets.xcassets"
            android_out_2 = tmp_path / "run2-android-res"
            ios_out_2 = tmp_path / "run2-Assets.xcassets"

            for android_out, ios_out in (
                (android_out_1, ios_out_1),
                (android_out_2, ios_out_2),
            ):
                result = subprocess.run(
                    [
                        sys.executable,
                        str(GENERATE_ICONS_SCRIPT),
                        "--android-res",
                        str(android_out),
                        "--ios-xcassets",
                        str(ios_out),
                    ],
                    capture_output=True,
                    text=True,
                )
                self.assertEqual(result.returncode, 0, result.stderr)

            # Same-host runs must be byte-for-byte identical.
            self.assertEqual(
                _snapshot_tree(android_out_1),
                _snapshot_tree(android_out_2),
                "Generated Android icons are not deterministic on the same host",
            )
            self.assertEqual(
                _snapshot_tree(ios_out_1),
                _snapshot_tree(ios_out_2),
                "Generated iOS AppIcons are not deterministic on the same host",
            )

            # Cross-platform template parity (handles ARM64 NEON / Apple zlib PNG encoding variance).
            if ANDROID_TEMPLATES.is_dir():
                self._assert_matches_template(android_out_1, ANDROID_TEMPLATES / "res", "Android icons")
            self._assert_matches_template(ios_out_1, IOS_TEMPLATES / "Assets.xcassets", "iOS AppIcons")


class AppleManifestsAndTauriConfTests(unittest.TestCase):
    def test_privacy_manifest_plist_keys(self) -> None:
        manifest = plistlib.loads((IOS_TEMPLATES / "PrivacyInfo.xcprivacy").read_bytes())
        self.assertIs(manifest["NSPrivacyTracking"], False)
        self.assertEqual(manifest["NSPrivacyTrackingDomains"], [])
        self.assertEqual(manifest["NSPrivacyCollectedDataTypes"], [])

        accessed = {
            entry["NSPrivacyAccessedAPIType"]: entry["NSPrivacyAccessedAPITypeReasons"]
            for entry in manifest["NSPrivacyAccessedAPITypes"]
        }
        self.assertEqual(
            accessed,
            {
                "NSPrivacyAccessedAPICategoryFileTimestamp": ["C617.1"],
                "NSPrivacyAccessedAPICategoryDiskSpace": ["E174.1"],
                "NSPrivacyAccessedAPICategoryUserDefaults": ["CA92.1"],
            },
        )

    def test_ios_info_plist_overlays_and_entitlements(self) -> None:
        overlay = plistlib.loads((IOS_TEMPLATES / "Info.plist.overlay.xml").read_bytes())
        self.assertEqual(overlay["UIBackgroundModes"], ["audio"])
        self.assertEqual(
            overlay["NSAppTransportSecurity"],
            {"NSAllowsLocalNetworking": True},
        )
        self.assertIs(overlay["UIFileSharingEnabled"], True)
        self.assertIs(overlay["LSSupportsOpeningDocumentsInPlace"], True)
        self.assertIs(overlay["ITSAppUsesNonExemptEncryption"], False)
        overlay_manifest = overlay["UIApplicationSceneManifest"]
        self.assertIs(overlay_manifest["UIApplicationSupportsMultipleScenes"], False)
        overlay_scenes = overlay_manifest["UISceneConfigurations"][
            "UIWindowSceneSessionRoleApplication"
        ]
        self.assertEqual(len(overlay_scenes), 1)
        self.assertEqual(overlay_scenes[0]["UISceneConfigurationName"], "Default Configuration")
        self.assertEqual(overlay_scenes[0]["UISceneDelegateClassName"], "TaoSceneDelegate")

        carplay = plistlib.loads((IOS_TEMPLATES / "Info.plist.carplay.overlay.xml").read_bytes())
        manifest = carplay["UIApplicationSceneManifest"]
        self.assertIs(manifest["UIApplicationSupportsMultipleScenes"], True)
        carplay_scenes = manifest["UISceneConfigurations"][
            "CPTemplateApplicationSceneSessionRoleApplication"
        ]
        self.assertEqual(len(carplay_scenes), 1)
        self.assertEqual(carplay_scenes[0]["UISceneDelegateClassName"], "KokisCarPlaySceneDelegate")
        self.assertEqual(carplay_scenes[0]["UISceneClassName"], "CPTemplateApplicationScene")

        baseline_ent = plistlib.loads((IOS_TEMPLATES / "KokisMobile.entitlements").read_bytes())
        self.assertEqual(baseline_ent, {})

        carplay_ent = plistlib.loads(
            (IOS_TEMPLATES / "KokisMobile.carplay.entitlements").read_bytes()
        )
        self.assertIs(carplay_ent["com.apple.developer.carplay-audio"], True)

    def test_tauri_conf_mobile_sdk_floors_and_strict_csp(self) -> None:
        conf = json.loads(TAURI_CONF.read_text(encoding="utf-8"))
        bundle = conf["bundle"]
        self.assertIs(bundle["active"], False)
        self.assertEqual(
            bundle["icon"],
            ["icons/icon.png", "icons/icon.ico", "icons/icon.icns"],
        )
        self.assertEqual(bundle["android"]["minSdkVersion"], 24)
        self.assertEqual(bundle["iOS"]["minimumSystemVersion"], "15.0")

        csp = conf["app"]["security"]["csp"]
        self.assertIn("default-src 'self'", csp)
        self.assertIn("object-src 'none'", csp)
        self.assertIn("frame-ancestors 'none'", csp)
        cap_ids = [cap["identifier"] for cap in conf["app"]["security"]["capabilities"]]
        self.assertEqual(cap_ids, ["main-core", "desktop-window-controls"])


class ConfigureMobileProjectTests(unittest.TestCase):
    def _run_configure(self, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(CONFIGURE_SCRIPT), *args],
            capture_output=True,
            text=True,
        )

    def _create_mock_android(self, root: Path) -> Path:
        main_dir = root / "app" / "src" / "main"
        main_dir.mkdir(parents=True)
        manifest = main_dir / "AndroidManifest.xml"
        manifest.write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n'
            '    xmlns:tools="http://schemas.android.com/tools">\n'
            '    <uses-permission android:name="android.permission.INTERNET" />\n'
            '    <application\n'
            '        android:icon="@mipmap/ic_launcher"\n'
            '        android:label="@string/app_name"\n'
            '        android:theme="@style/Theme.kokis_mobile"\n'
            '        android:usesCleartextTraffic="true"\n'
            '        tools:targetApi="34">\n'
            '        <activity android:name=".MainActivity" android:exported="true" />\n'
            '    </application>\n'
            '</manifest>\n',
            encoding="utf-8",
        )
        return root

    def _create_mock_ios(self, root: Path, subdir: str = "kokis-mobile_iOS") -> Path:
        bundle_dir = root / subdir if subdir else root
        bundle_dir.mkdir(parents=True)
        info_plist = bundle_dir / "Info.plist"
        base_plist = {
            "CFBundleIdentifier": "$(PRODUCT_BUNDLE_IDENTIFIER)",
            "CFBundleName": "Kokis Mobile",
            "CFBundleShortVersionString": "0.1.0-beta.1",
            "UIBackgroundModes": ["fetch", "audio"],
            "NSAppTransportSecurity": {"NSAllowsArbitraryLoads": False},
            "UIApplicationSceneManifest": {
                "UIApplicationSupportsMultipleScenes": False,
                "UISceneConfigurations": {
                    "UIWindowSceneSessionRoleApplication": [
                        {
                            "UISceneConfigurationName": "Default Configuration",
                            "UISceneDelegateClassName": "$(PRODUCT_MODULE_NAME).SceneDelegate",
                        }
                    ]
                },
            },
        }
        info_plist.write_bytes(plistlib.dumps(base_plist, fmt=plistlib.FMT_XML))

        # Seed a stale AppIcon PNG to verify pruning inside AppIcon.appiconset.
        stale_icon = bundle_dir / "Assets.xcassets" / "AppIcon.appiconset" / "stale-legacy.png"
        stale_icon.parent.mkdir(parents=True)
        stale_icon.write_bytes(b"stale")
        return root

    @unittest.skipUnless(ANDROID_TEMPLATES.is_dir(), "Android templates live in thxrul/kokis-android")
    def test_android_patch_and_idempotence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            android_dir = self._create_mock_android(Path(tmp) / "android")

            # --check fails before patching
            pre_check = self._run_configure("--android", str(android_dir), "--check")
            self.assertNotEqual(pre_check.returncode, 0)

            # First run patches manifest + copies network_security_config + 23 icon files
            first = self._run_configure("--android", str(android_dir))
            self.assertEqual(first.returncode, 0, first.stderr)
            self.assertIn("25 file(s) updated", first.stdout)

            manifest_path = android_dir / "app" / "src" / "main" / "AndroidManifest.xml"
            manifest_bytes_after_first = manifest_path.read_bytes()
            root = ET.fromstring(manifest_bytes_after_first)
            app = root.find("application")
            self.assertIsNotNone(app)
            self.assertEqual(
                app.get(f"{{{ANDROID_NS}}}networkSecurityConfig"),
                "@xml/network_security_config",
            )
            self.assertEqual(app.get(f"{{{ANDROID_NS}}}usesCleartextTraffic"), "false")
            self.assertEqual(app.get(f"{{{ANDROID_NS}}}enableOnBackInvokedCallback"), "true")
            # Preserves existing attributes and namespace prefixes (including tools:)
            self.assertEqual(app.get(f"{{{TOOLS_NS}}}targetApi"), "34")
            self.assertIn("tools:targetApi=", manifest_bytes_after_first.decode("utf-8"))
            self.assertIsNotNone(app.find("activity"))

            net_sec = android_dir / "app" / "src" / "main" / "res" / "xml" / "network_security_config.xml"
            self.assertEqual(
                net_sec.read_bytes(),
                (ANDROID_TEMPLATES / "network_security_config.xml").read_bytes(),
            )
            self.assertTrue(
                (android_dir / "app" / "src" / "main" / "res" / "mipmap-anydpi-v26" / "ic_launcher.xml").is_file()
            )
            self.assertTrue(
                (android_dir / "app" / "src" / "main" / "res" / "mipmap-xxxhdpi" / "ic_launcher_monochrome.png").is_file()
            )

            # --check now passes
            post_check = self._run_configure("--android", str(android_dir), "--check")
            self.assertEqual(post_check.returncode, 0, post_check.stderr)

            # Second run is 100% byte-for-byte idempotent
            snapshot_after_first = _snapshot_tree(android_dir)
            second = self._run_configure("--android", str(android_dir))
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertIn("0 file(s) updated", second.stdout)
            self.assertEqual(_snapshot_tree(android_dir), snapshot_after_first)

    def test_ios_baseline_patch_and_idempotence(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ios_dir = self._create_mock_ios(Path(tmp) / "apple")
            bundle_dir = ios_dir / "kokis-mobile_iOS"

            pre_check = self._run_configure("--ios", str(ios_dir), "--check")
            self.assertNotEqual(pre_check.returncode, 0)

            first = self._run_configure("--ios", str(ios_dir))
            self.assertEqual(first.returncode, 0, first.stderr)

            plist_data = plistlib.loads((bundle_dir / "Info.plist").read_bytes())
            self.assertEqual(plist_data["CFBundleIdentifier"], "$(PRODUCT_BUNDLE_IDENTIFIER)")
            self.assertEqual(plist_data["CFBundleShortVersionString"], "0.1.0")
            self.assertEqual(plist_data["UIBackgroundModes"], ["fetch", "audio"])
            self.assertEqual(
                plist_data["NSAppTransportSecurity"],
                {"NSAllowsArbitraryLoads": False, "NSAllowsLocalNetworking": True},
            )
            self.assertIs(plist_data["UIFileSharingEnabled"], True)
            self.assertIs(plist_data["LSSupportsOpeningDocumentsInPlace"], True)
            self.assertIs(plist_data["ITSAppUsesNonExemptEncryption"], False)
            # Default merge configures TaoSceneDelegate for single-window UIScene lifecycle
            # and does NOT enable CarPlay.
            default_manifest = plist_data["UIApplicationSceneManifest"]
            self.assertIs(default_manifest["UIApplicationSupportsMultipleScenes"], False)
            self.assertEqual(
                default_manifest["UISceneConfigurations"]["UIWindowSceneSessionRoleApplication"][0][
                    "UISceneDelegateClassName"
                ],
                "TaoSceneDelegate",
            )
            self.assertNotIn(
                "CPTemplateApplicationSceneSessionRoleApplication",
                default_manifest["UISceneConfigurations"],
            )

            self.assertEqual(
                (bundle_dir / "PrivacyInfo.xcprivacy").read_bytes(),
                (IOS_TEMPLATES / "PrivacyInfo.xcprivacy").read_bytes(),
            )
            self.assertEqual(
                plistlib.loads((bundle_dir / "KokisMobile.entitlements").read_bytes()),
                {},
            )
            # Stale icon pruned; fresh AppIcon-1024.png copied
            self.assertFalse(
                (bundle_dir / "Assets.xcassets" / "AppIcon.appiconset" / "stale-legacy.png").exists()
            )
            self.assertTrue(
                (bundle_dir / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon-1024.png").is_file()
            )

            post_check = self._run_configure("--ios", str(ios_dir), "--check")
            self.assertEqual(post_check.returncode, 0, post_check.stderr)

            snapshot_after_first = _snapshot_tree(ios_dir)
            second = self._run_configure("--ios", str(ios_dir))
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertIn("0 file(s) updated", second.stdout)
            self.assertEqual(_snapshot_tree(ios_dir), snapshot_after_first)

    def test_ios_carplay_opt_in_preserves_phone_scene_and_is_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ios_dir = self._create_mock_ios(Path(tmp) / "apple", subdir="CustomApp_iOS")
            bundle_dir = ios_dir / "CustomApp_iOS"
            # Also simulate Tauri's top-level gen/apple/Assets.xcassets
            (ios_dir / "Assets.xcassets" / "AppIcon.appiconset").mkdir(parents=True)

            first = self._run_configure("--ios", str(ios_dir), "--enable-carplay")
            self.assertEqual(first.returncode, 0, first.stderr)

            plist_data = plistlib.loads((bundle_dir / "Info.plist").read_bytes())
            scene_manifest = plist_data["UIApplicationSceneManifest"]
            self.assertIs(scene_manifest["UIApplicationSupportsMultipleScenes"], True)
            configs = scene_manifest["UISceneConfigurations"]
            # Existing phone window scene preserved with TaoSceneDelegate
            self.assertEqual(len(configs["UIWindowSceneSessionRoleApplication"]), 1)
            self.assertEqual(
                configs["UIWindowSceneSessionRoleApplication"][0]["UISceneDelegateClassName"],
                "TaoSceneDelegate",
            )
            # CarPlay scene added
            carplay_scenes = configs["CPTemplateApplicationSceneSessionRoleApplication"]
            self.assertEqual(len(carplay_scenes), 1)
            self.assertEqual(
                carplay_scenes[0]["UISceneDelegateClassName"],
                "KokisCarPlaySceneDelegate",
            )
            # Entitlements include carplay-audio
            ent = plistlib.loads((bundle_dir / "KokisMobile.entitlements").read_bytes())
            self.assertIs(ent["com.apple.developer.carplay-audio"], True)
            # Top-level Assets.xcassets synced too
            self.assertTrue(
                (ios_dir / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon-1024.png").is_file()
            )

            check = self._run_configure("--ios", str(ios_dir), "--enable-carplay", "--check")
            self.assertEqual(check.returncode, 0, check.stderr)

            snapshot = _snapshot_tree(ios_dir)
            second = self._run_configure("--ios", str(ios_dir), "--enable-carplay")
            self.assertEqual(second.returncode, 0, second.stderr)
            self.assertIn("0 file(s) updated", second.stdout)
            self.assertEqual(_snapshot_tree(ios_dir), snapshot)

    def test_error_handling_for_invalid_inputs(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            # Missing target directories
            self.assertNotEqual(
                self._run_configure("--android", str(tmp_path / "missing")).returncode, 0
            )
            self.assertNotEqual(
                self._run_configure("--ios", str(tmp_path / "missing")).returncode, 0
            )
            # No platform flag
            self.assertNotEqual(self._run_configure().returncode, 0)
            # --enable-carplay without --ios
            self.assertNotEqual(
                self._run_configure("--android", str(tmp_path), "--enable-carplay").returncode,
                0,
            )

            # Malformed AndroidManifest.xml
            bad_android = tmp_path / "bad_android"
            bad_manifest = bad_android / "app" / "src" / "main" / "AndroidManifest.xml"
            bad_manifest.parent.mkdir(parents=True)
            bad_manifest.write_text("<manifest><unclosed></manifest>", encoding="utf-8")
            self.assertNotEqual(
                self._run_configure("--android", str(bad_android)).returncode, 0
            )

            # Malformed Info.plist
            bad_ios = tmp_path / "bad_ios"
            bad_ios.mkdir()
            (bad_ios / "Info.plist").write_text("not a valid plist", encoding="utf-8")
            self.assertNotEqual(
                self._run_configure("--ios", str(bad_ios)).returncode, 0
            )


if __name__ == "__main__":
    unittest.main()
