# Draws paper.png: 信 ("letter") over and over, like the inside of an envelope that lets nobody read through it. The edges meet.
# Usage: python3 tools/paper.py
from PIL import Image, ImageDraw, ImageFont
K, T = 8, 22      # drawn 8 times as big; one letter every 22 points
font = ImageFont.truetype('/System/Library/Fonts/Hiragino Sans GB.ttc', 15 * K)      # not the letter of the logo: this small, its thin lines are lost
letter = Image.new('L', (T * K, T * K), 0)
ImageDraw.Draw(letter).text((T * K // 2, T * K // 2), '信', font=font, fill=255, anchor='mm')
letter = letter.rotate(18, Image.BICUBIC)
sheet = Image.new('L', (2 * T * K, 2 * T * K), 0)
for at in (0, T * K):
    sheet.paste(letter, (at, at))
shade = sheet.resize((4 * T, 4 * T), Image.LANCZOS).point(lambda v: int(v * .13))
paper = Image.new('RGBA', shade.size, (70, 74, 110, 0))
paper.putalpha(shade)
paper.save('paper.png', optimize=True)
