# Draws the icon: a small window with 信 ("letter") in it. Usage: python3 tools/icons.py
from PIL import Image, ImageDraw, ImageFont
S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((132, 190, 892, 880), 60, fill='#a9a9a9')
d.rounded_rectangle((132, 150, 892, 840), 60, fill='#ffffff', outline='#b0b0b0', width=14)
d.rounded_rectangle((132, 150, 892, 330), 60, fill='#d8d8d8', outline='#b0b0b0', width=14)
d.rectangle((146, 270, 878, 330), fill='#d8d8d8')
d.line((132, 330, 892, 330), fill='#b0b0b0', width=14)
# The same letter as in logo.svg: see tools/logo.swift.
font = next(f for f in (ImageFont.truetype('/System/Library/Fonts/ヒラギノ明朝 ProN.ttc', 440, index=i) for i in range(4)) if f.getname()[1] == 'W6' and 'ProN' in f.getname()[0])
d.text((512, 590), '信', font=font, fill='#1d2088', anchor='mm')
# The tab of a desktop browser: the window alone, as large as it fits.
window = img.crop(img.getbbox())
side = max(window.size)
tab = Image.new('RGBA', (side, side), (0, 0, 0, 0))
tab.paste(window, ((side - window.width) // 2, (side - window.height) // 2))
tab.resize((192, 192), Image.LANCZOS).save('favicon.png', optimize=True)
# The phone and the notifications take no transparency: the same on grey.
flat = Image.alpha_composite(Image.new('RGBA', (S, S), '#eaeaea'), img).convert('RGB')
for size in (180, 192, 512):
    flat.resize((size, size), Image.LANCZOS).save(f'icon-{size}.png', optimize=True)
