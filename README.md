# Meadow Lake Three.js — Rainbow Meadow Pond

An interactive photorealistic Three.js `0.187.0` WebGL2 3D scene depicting a sunlit wildflower meadow pond beneath rolling green hills, real AWS Terrarium DEM mountain ridges, a real photographed Poly Haven 360° cumulus sky, and a delicate additive optical rainbow reflected in colorless Schlick-Fresnel pond water.

## Key Features

- **Real Photographed 360° Cumulus Sky & Optical Rainbow**: Poly Haven CC0 `kloofendal_48d_partly_cloudy_puresky` equirectangular sky with an additive Gaussian-spectrum primary rainbow and Alexander's band inner brightening, reflected physically in the pond water.
- **Real AWS Terrarium DEM Elevation & CC0 PBR Scans**: Decoded SRTM/AWS Elevation Tiles Terrarium heightfield (`z12/2013/1306`, Lake District, UK) paired with Poly Haven 1K PBR scans (`sparse_grass`, `aerial_grass_rock`, `coast_sand_01`, `sandy_gravel_02`, `bark_willow`, `leaves_forest_ground`).
- **Colorless Physical Water Optics & GPGPU Wave Solver**: True dielectric Schlick Fresnel (`F0 = 0.02`) colorless freshwater with Beer-Lambert attenuation, separate discrete click/tap ripples and continuous directional drag wakes, idle-sleep GPU governor, and 512×512 Jacobian caustics.
- **Full-Valley 2-Tier GPU-Instanced Grass & High-Detail Botanicals**: Long 3D modeled curvy lush foreground grass + velvety hillside grass with baked directional tree-canopy shadows and multi-tone color variation, 1024px veined oak canopies with multi-order forked branches, 256px silky poppies & golden buttercups, and matte purple lupine spikes.
- **Shade Device Lab Mobile Optimization**: Passes Samsung Galaxy M02s (`Adreno 506`, 412×915) and Intel UHD 600 budgets (`drawCalls: 11 <= 150`, `triangles: 226,830 <= 250,000`, `programs: 18 <= 60`, `canvasPixels: 327,552 <= 329,600`, `errors: 0`).
