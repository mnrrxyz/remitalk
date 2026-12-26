# Draws the icon: a small window with 信 ("letter") in it. Usage: python3 tools/icons.py
from PIL import Image, ImageDraw, ImageFont
S = 1024
img = Image.new('RGB', (S, S), '#eaeaea')
d = ImageDraw.Draw(img)
d.rounded_rectangle((132, 190, 892, 880), 60, fill='#a9a9a9')
d.rounded_rectangle((132, 150, 892, 840), 60, fill='#ffffff', outline='#b0b0b0', width=14)
d.rounded_rectangle((132, 150, 892, 330), 60, fill='#d8d8d8', outline='#b0b0b0', width=14)
d.rectangle((146, 270, 878, 330), fill='#d8d8d8')
d.line((132, 330, 892, 330), fill='#b0b0b0', width=14)
font = ImageFont.truetype('/System/Library/Fonts/ヒラギノ角ゴシック W5.ttc', 420)
d.text((512, 590), '信', font=font, fill='#6a73b8', anchor='mm')
for size in (180, 192, 512):
    img.resize((size, size), Image.LANCZOS).save(f'icon-{size}.png', optimize=True)
