declare namespace GoogleAppsScript {
  namespace Libraries {
    /**
     * Google Apps Script Image Library (`ImgApp`)
     * @scriptId 1T03nYHRho6XMWYcaumClcWr6ble65mAT8OLJqRFJ5lukPVogAN2NDl-y
     * @see https://github.com/tanaikech/ImgApp
     */
    namespace ImgApp {
      type ImageIdentification =
        'png' | 'jpg' | 'gif' | 'bmp' | 'tiff' | string;

      interface SizeResult {
        identification: ImageIdentification;
        width: number;
        height: number;
        filesize: number;
        dpi: number | null;
      }

      interface ResizeResult {
        blob: GoogleAppsScript.Base.Blob;
        originalwidth: number;
        originalheight: number;
        resizedwidth: number;
        resizedheight: number;
        identification: ImageIdentification;
      }

      interface UpdateThumbnailResult {
        id: string;
        mimeType: string;
        name: string;
        thumbnailVersion?: string;
        thumbnailLink?: string;
      }

      interface CropOptions {
        blob: GoogleAppsScript.Base.Blob;
        unit: 'pixel' | 'percent';
        crop: {
          t?: number;
          b?: number;
          l?: number;
          r?: number;
        };
        outputWidth?: number;
      }

      interface MergeOptions {
        merge: GoogleAppsScript.Base.Blob[][];
        outputWidth?: number;
      }

      type EditImageObject =
        CropOptions | MergeOptions | Record<string, unknown>;

      interface ExtractTextOptions {
        language?: string;
      }

      interface ExtractTextResult {
        text: string;
      }

      interface SizeError {
        Error: string;
      }

      function getSize(
        blob: GoogleAppsScript.Base.Blob,
      ): SizeResult | SizeError;

      function doResize(
        fileIdOrBlob: string | GoogleAppsScript.Base.Blob,
        width: number,
        mimeType?: string | null,
      ): ResizeResult;

      function updateThumbnail(
        imgFileId: string,
        srcFileId: string,
      ): UpdateThumbnailResult;

      function editImage(object: EditImageObject): GoogleAppsScript.Base.Blob;

      function extractText(
        blob: GoogleAppsScript.Base.Blob,
        options?: ExtractTextOptions,
      ): ExtractTextResult;
    }
  }
}
