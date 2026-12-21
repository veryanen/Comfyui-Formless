"""Compare decoded image pixels; does not compare metadata or file bytes."""
import argparse,json,sys
import numpy as np
from PIL import Image

def main():
    parser=argparse.ArgumentParser(description='比较两张图片的解码像素。')
    parser.add_argument('reference');parser.add_argument('candidate')
    args=parser.parse_args()
    with Image.open(args.reference) as a,Image.open(args.candidate) as b:
        # Compare visible RGB and alpha consistently across PNG/JPEG containers.
        x,y=np.asarray(a.convert('RGBA')),np.asarray(b.convert('RGBA'))
    if x.shape!=y.shape:
        print(json.dumps({'equal':False,'reference_shape':x.shape,'candidate_shape':y.shape},ensure_ascii=False));return 1
    d=np.abs(x.astype(np.int16)-y.astype(np.int16))
    equal=bool(np.array_equal(x,y))
    print(json.dumps({'equal':equal,'different_pixels':int(np.any(d,axis=-1).sum()),'maximum_channel_difference':int(d.max()),'mean_channel_difference':float(d.mean())},ensure_ascii=False))
    return 0 if equal else 1
if __name__=='__main__':sys.exit(main())
