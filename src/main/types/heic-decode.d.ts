declare module "heic-decode" {
  interface DecodedHeicImage {
    width: number
    height: number
    /** RGBA, 4 bytes per pixel, transforms (rotation/mirroring) already applied */
    data: Uint8ClampedArray<ArrayBuffer>
  }

  function decode(input: { buffer: Uint8Array }): Promise<DecodedHeicImage>

  export default decode
}
