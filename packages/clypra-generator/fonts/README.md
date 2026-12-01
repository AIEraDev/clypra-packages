# Preview fonts

These files are the same Google Fonts families used by the editor's browser
font loader. They are bundled only so generator previews and thumbnails use
the same faces instead of silently falling back to an installed system font.

The families are licensed under the SIL Open Font License 1.1:

- Poppins: https://github.com/itfoundry/Poppins
- Montserrat: https://github.com/JulietaUla/Montserrat
- Inter: https://github.com/rsms/inter
- Outfit: https://github.com/Outfitio/Outfit-font
- Anton, Bebas Neue, Bangers, Dancing Script, Oswald, Pacifico, Permanent Marker,
  Playfair Display, Press Start 2P and Raleway: https://github.com/google/fonts

The generator registers the base family names and the editor's `* Variable`
aliases. If a deployment supplies a different approved font directory, set
`CLYPRA_PREVIEW_FONT_DIR` to that directory.
