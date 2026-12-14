# Brand font (encrypted)

`AMoshref-NaskhV2-Regular.otf` is © Ali Moshref (AMSoft), all rights reserved — it is **not** redistributed here.
The workflows decrypt it at run time with the `FONT_KEY` repository secret:

    openssl enc -d -aes-256-cbc -pbkdf2 -in brand-private/AMoshref-NaskhV2-Regular.otf.enc \
      -out public/fonts/AMoshref-NaskhV2-Regular.otf -pass env:FONT_KEY

Forks without the key render with the KFGQPC Uthmanic Hafs font automatically.
