"""Nori Krita native runner: declarative local SVG layers, no desktop input."""
import json
import os
import re
import hashlib
import time
import zipfile
import xml.etree.ElementTree as ET

SVG_NS="http://www.w3.org/2000/svg"
XLINK_NS="http://www.w3.org/1999/xlink"
ALLOWED={"svg","g","defs","path","rect","circle","ellipse","line","polyline","polygon","linearGradient","radialGradient","stop","clipPath","mask","text","tspan"}
SAFE_ATTR={"id","viewBox","width","height","x","y","x1","x2","y1","y2","cx","cy","r","rx","ry","fx","fy","fr","d","points","transform","gradientTransform","gradientUnits","spreadMethod","offset","fill","fill-opacity","fill-rule","stroke","stroke-width","stroke-opacity","stroke-linecap","stroke-linejoin","stroke-miterlimit","stroke-dasharray","stroke-dashoffset","opacity","stop-color","stop-opacity","clip-path","clip-rule","clipPathUnits","mask","maskUnits","maskContentUnits","display","visibility","font-family","font-size","font-weight","font-style","text-anchor","dominant-baseline","letter-spacing","dx","dy","rotate","textLength","lengthAdjust","preserveAspectRatio","href","version"}
def validate_svg(svg):
    if not isinstance(svg,str) or not svg or len(svg)>2_000_000 or re.search(r"<!|<\?|\x00",svg,re.I):
        raise ValueError("Invalid or oversized SVG; do not include declarations or entities")
    root=ET.fromstring(svg)
    if root.tag not in ("svg","{"+SVG_NS+"}svg"):raise ValueError("SVG root required")
    count=0
    stack=[(root,0)]
    while stack:
        node,depth=stack.pop()
        count+=1
        if count>6000 or depth>48:raise ValueError("SVG exceeds complexity bounds")
        tag=node.tag
        if tag.startswith("{"+SVG_NS+"}"):tag=tag[len(SVG_NS)+2:]
        if tag not in ALLOWED:raise ValueError("Unsupported SVG element: "+str(tag))
        for raw,value in node.attrib.items():
            key=raw
            if key.startswith("{"+XLINK_NS+"}"):key=key[len(XLINK_NS)+2:]
            if key not in SAFE_ATTR:raise ValueError("Unsupported SVG attribute: "+str(key))
            if re.search(r"(?i)(?:javascript\s*:|file\s*:|https?\s*:|data\s*:|@import|expression\s*\()",value):raise ValueError("External or executable SVG reference")
            for ref in re.findall(r"url\s*\((.*?)\)",value,re.I):
                if not re.fullmatch(r"\s*['\"]?#[A-Za-z_][A-Za-z0-9_.:-]*['\"]?\s*",ref):raise ValueError("Only local SVG url(#id) references are allowed")
            if key=="href" and not re.fullmatch(r"#[A-Za-z_][A-Za-z0-9_.:-]*",value):raise ValueError("Only local SVG href references are allowed")
        stack.extend((child,depth+1) for child in node)
    return count

def write_json(path,value):
    temp=path+".tmp"
    with open(temp,"x",encoding="utf-8") as f:json.dump(value,f,ensure_ascii=False)
    os.replace(temp,path)

def run(args):
    if len(args)!=1:raise ValueError("Expected exact Nori request file")
    request=os.path.abspath(args[0])
    root=os.path.dirname(request)
    receipt=os.path.join(root,"receipt.json")
    doc=None
    try:
        with open(request,encoding="utf-8") as f:job=json.load(f)
        if job.get("contract")!="nori.krita-draw.v1" or not re.fullmatch(r"[a-f0-9-]{36}",job.get("jobId","")):raise ValueError("Invalid job contract")
        width,height=job["width"],job["height"];layers=job["layers"]
        if not isinstance(width,int) or not isinstance(height,int) or width<1 or height<1 or width>8192 or height>8192 or width*height>16_777_216 or not isinstance(layers,list) or not 1<=len(layers)<=32 or width*height*len(layers)>134_217_728:raise ValueError("Image/layer budget exceeded")
        for item in layers:
            if not isinstance(item.get("name"),str) or not item["name"] or len(item["name"])>100:raise ValueError("Layer name required")
            validate_svg(item["svg"])
        from krita import Krita
        from PyQt5.QtWidgets import QApplication
        from PyQt5.QtGui import QImage,QColor
        from PyQt5.QtCore import QBuffer,QIODevice
        app=Krita.instance();app.setBatchmode(True)
        doc=app.createDocument(width,height,job["title"],"RGBA","U8","",72.0)
        if doc is None:raise RuntimeError("Krita createDocument failed")
        doc.setBatchmode(True)
        # Only the new job-owned document is changed. Keep transparent canvas.
        doc.setBackgroundColor(QColor(0,0,0,0))
        for node in list(doc.rootNode().childNodes()):node.remove()
        actual=[]
        for item in layers:
            layer=doc.createVectorLayer(item["name"])
            if layer is None or not doc.rootNode().addChildNode(layer,None):raise RuntimeError("Krita could not create layer")
            shapes=layer.addShapesFromSvg(item["svg"])
            if not shapes:raise RuntimeError("Krita imported zero shapes: "+item["name"])
            actual.append((item["name"],layer,len(shapes)))
        for _ in range(5):
            QApplication.processEvents();doc.refreshProjection();doc.waitForDone();time.sleep(0.04)
        def png(data):
            raw=bytes(data)
            if len(raw)!=width*height*4:raise RuntimeError("Unexpected RGBA projection length")
            img=QImage(raw,width,height,QImage.Format_ARGB32).copy()
            buf=QBuffer();buf.open(QIODevice.WriteOnly)
            if not img.save(buf,"PNG"):raise RuntimeError("PNG encoding failed")
            return bytes(buf.data())
        merged=png(doc.pixelData(0,0,width,height))
        ora=os.path.join(root,"render.ora")
        image=ET.Element("image",{"w":str(width),"h":str(height),"name":job["title"],"version":"0.0.3"})
        stack=ET.SubElement(image,"stack")
        with zipfile.ZipFile(ora,"x",compression=zipfile.ZIP_DEFLATED) as z:
            z.writestr("mimetype","image/openraster",compress_type=zipfile.ZIP_STORED)
            for i,(name,layer,shapes) in enumerate(reversed(actual)):
                src="data/layer"+str(i)+".png"
                z.writestr(src,png(layer.projectionPixelData(0,0,width,height)))
                ET.SubElement(stack,"layer",{"name":name,"src":src,"x":"0","y":"0","opacity":"1.0","visibility":"visible","composite-op":"svg:src-over"})
            z.writestr("stack.xml",ET.tostring(image,encoding="utf-8",xml_declaration=True))
            z.writestr("mergedimage.png",merged)
        with open(os.path.join(root,"render.png"),"xb") as f:f.write(merged)
        evidence=[]
        for name in ("render.ora","render.png"):
            file=os.path.join(root,name)
            with open(file,"rb") as f:digest=hashlib.file_digest(f,"sha256").hexdigest()
            evidence.append({"name":name,"bytes":os.path.getsize(file),"sha256":digest})
        write_json(receipt,{"contract":"nori.krita-render.v1","jobId":job["jobId"],"ok":True,"version":app.version(),"width":width,"height":height,"layers":[{"name":name,"shapes":shapes} for name,layer,shapes in actual],"files":evidence})
    except Exception as error:
        try:write_json(receipt,{"contract":"nori.krita-render.v1","jobId":job.get("jobId") if "job" in locals() else None,"ok":False,"message":str(error)[:500]})
        except Exception:pass
    finally:
        if doc is not None:
            try:doc.setModified(False);doc.close()
            except Exception:pass
