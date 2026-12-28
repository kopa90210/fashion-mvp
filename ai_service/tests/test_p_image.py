import io
import json
import os
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image, ImageDraw

from ai_service.providers.outfit import p_image as grid


def fixture_crops():
    crops = {}
    for category, color in zip(grid.SLOTS, ("black", "gray", "navy", "brown")):
        im = Image.new("RGBA", (150, 180), (255, 0, 0, 0))
        ImageDraw.Draw(im).rectangle((20, 10, 130, 160), fill=color)
        crops[category] = im
    return crops


@pytest.mark.parametrize("delivery_url", [
    "https://api.pruna.ai/v1/predictions/delivery/a/b/out.png",
    "/v1/predictions/delivery/a/b/out.png",
])
def test_real_request_shape_and_hidden_pixels(delivery_url):
    crops = fixture_crops()
    requests = []
    def serve(req):
        requests.append(req.method)
        assert req.headers["apikey"] == "test"
        if req.url.path == "/v1/files":
            assert b'name="content"' in req.content
            png = req.content[req.content.index(bytes.fromhex("89504e47")):]
            assert Image.open(io.BytesIO(png)).getpixel((190, 190)) == (255, 255, 255)
            return httpx.Response(201, json={"urls": {"get": grid.API + "/files/sample"}})
        if req.url.path == "/v1/predictions":
            assert req.headers["model"] == "p-image-2"
            assert req.headers["try-sync"] == "true"
            arg = json.loads(req.content)["input"]
            assert arg["images"] == [grid.API + "/files/sample"]
            assert arg["megapixels"] == 1 and arg["aspect_ratio"] == "1:1"
            return httpx.Response(200, json={"status": "succeeded", "generation_url": delivery_url})
        assert req.url.host == "api.pruna.ai"
        assert req.url.path == "/v1/predictions/delivery/a/b/out.png"
        return httpx.Response(200, content=grid.sheet(crops))
    tiles = grid.generate(crops, "test", transport=httpx.MockTransport(serve))
    assert requests == ["POST", "POST", "GET"]
    for name, tile in tiles.items():
        assert tile.size == (512, 512)
        assert tile.getpixel((256, 256)) == crops[name].getpixel((75, 90))[:3]


@pytest.mark.parametrize("url", [
    "http://api.pruna.ai/v1/files/a",
    "https://example.org/v1/files/a",
    "https://api.pruna.ai/v1/files/../bad",
    "https://api.pruna.ai@bad/v1/files/x",
    "//api.pruna.ai/v1/files/a",
    "//example.org/v1/files/a",
    "///v1/files/a",
    "/v1/files/../bad",
    "/v1/files/a?unexpected=query",
    "/v1/predictions/delivery/a/b/out.png",
])
def test_block_unexpected_destinations(url):
    with pytest.raises(ValueError):
        grid._check_url(url, "/v1/files/")


def test_source_reference_sends_photo_pixels_without_metadata():
    source = Image.new("RGB", (1600, 800), "navy")
    source.info["exif"] = b"private-photo-metadata"
    requests = []

    def serve(request):
        requests.append(request.method)
        if request.url.path == "/v1/files":
            assert b'filename="outfit.jpg"' in request.content
            assert b"private-photo-metadata" not in request.content
            jpeg = request.content[request.content.index(b"\xff\xd8\xff"):]
            with Image.open(io.BytesIO(jpeg)) as photo:
                assert photo.size == (1536, 768)
                assert photo.getpixel((0, 0))[2] > 120
                assert not photo.getexif()
            return httpx.Response(201, json={"urls": {"get": "/v1/files/source"}})
        if request.url.path == "/v1/predictions":
            payload = json.loads(request.content)["input"]
            assert payload["images"] == [grid.API + "/files/source"]
            assert payload["prompt"] == grid.SOURCE_PROMPT
            return httpx.Response(200, json={"status": "succeeded", "generation_url": "/v1/predictions/delivery/source.png"})
        return httpx.Response(200, content=grid.sheet(fixture_crops()))

    tiles = grid.generate_from_photo(source, "test", transport=httpx.MockTransport(serve))
    assert tuple(tiles) == grid.SLOTS
    assert requests == ["POST", "POST", "GET"]


@pytest.mark.parametrize("defect", ["blank", "edge", "repeat", "wrong_size"])
def test_bad_layout(defect):
    im = Image.open(io.BytesIO(grid.sheet(fixture_crops())))
    if defect == "blank":
        im.paste("white", (0, 0, 512, 512))
    elif defect == "repeat":
        im.paste(im.crop((0, 0, 512, 512)), (512, 0))
    elif defect == "wrong_size":
        im = im.resize((512, 1024))
    else:
        ImageDraw.Draw(im).rectangle((490, 100, 540, 240), fill="black")
    buf = io.BytesIO()
    im.save(buf, "PNG")
    with pytest.raises(ValueError):
        grid.split(buf.getvalue())


def test_gate():
    settings = SimpleNamespace(pruna_demo_user_id="demo", pruna_api_key="test", supabase_url=grid.STAGING)
    job = dict(user_id="demo", total_attempts=1)
    assert grid.enabled(settings, job)
    assert not grid.enabled(settings, dict(job, user_id="stranger"))
    assert not grid.enabled(settings, dict(job, total_attempts=2))
    settings.supabase_url = "https://prod.supabase.co"
    assert not grid.enabled(settings, job)


@pytest.mark.skipif(os.getenv("OUTVIRA_LIVE_GRID") != "consented-test", reason="paid reference edit")
def test_live_grid(tmp_path):
    directory = Path(os.environ["OUTVIRA_REFERENCE_DIR"]).resolve()
    crops = {}
    for name in grid.SLOTS:
        with Image.open(directory / (name + ".png")) as im:
            crops[name] = im.convert("RGBA")
    tiles = grid.generate(crops, os.environ["PRUNA_API_KEY"])
    for name, tile in tiles.items():
        tile.save(tmp_path / (name + ".png"))
    print("Review locally:", tmp_path)


def test_single_pixel_outer_frame_is_not_a_clipped_garment():
    im = Image.open(io.BytesIO(grid.sheet(fixture_crops())))
    ImageDraw.Draw(im).rectangle((0, 0, 1023, 1023), outline="#e2e2e2", width=1)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=95)
    assert len(grid.split(buf.getvalue())) == 4


def test_outer_clipping_still_rejected():
    im = Image.open(io.BytesIO(grid.sheet(fixture_crops())))
    ImageDraw.Draw(im).rectangle((0, 100, 70, 240), fill="black")
    buf = io.BytesIO()
    im.save(buf, "PNG")
    with pytest.raises(ValueError, match="clipped"):
        grid.split(buf.getvalue())
