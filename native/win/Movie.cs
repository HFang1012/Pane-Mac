// Video, one frame at a time, for pane-files: read each frame with Media Foundation, crop, turn, flip and scale it
// here, and write it out as H.264 (or HEVC or AV1, where this PC can). Windows' own effect for this only works on PCs with the right graphics driver.
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

namespace PaneApp {
  // Only the calls used here have their real shape; the rest hold their place in the list, which is all COM goes by.
  [ComImport, Guid("2cd2d921-c447-44a7-a13c-4adabfc247e3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMFAttributes {
    void a1(); void a2(); void a3(); void a4();
    [PreserveSig] int GetUINT32([In] ref Guid k, out int v);
    [PreserveSig] int GetUINT64([In] ref Guid k, out long v);
    void a7(); void a8(); void a9(); void a10(); void a11(); void a12(); void a13(); void a14(); void a15(); void a16(); void a17(); void a18();
    void SetUINT32([In] ref Guid k, int v);
    void SetUINT64([In] ref Guid k, long v);
    void a21();
    void SetGUID([In] ref Guid k, [In] ref Guid v);
  }
  [ComImport, Guid("44ae0fa8-ea31-4109-8d2e-4cae4997c555"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMFMediaType { }
  [ComImport, Guid("045fa593-8799-42b8-bc8d-8968c6453507"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMFMediaBuffer { void Lock(out IntPtr p, out int max, out int len); void Unlock(); void GetCurrentLength(out int n); void SetCurrentLength(int n); void GetMaxLength(out int n); }
  [ComImport, Guid("c40a00f2-b93a-4d80-ae8c-5a1c634f58e4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMFSample {
    void a1(); void a2(); void a3(); void a4(); void a5(); void a6(); void a7(); void a8(); void a9(); void a10(); void a11(); void a12(); void a13(); void a14(); void a15();
    void a16(); void a17(); void a18(); void a19(); void a20(); void a21(); void a22(); void a23(); void a24(); void a25(); void a26(); void a27(); void a28(); void a29(); void a30();
    void GetSampleFlags(out int f); void SetSampleFlags(int f); void GetSampleTime(out long t); void SetSampleTime(long t); void GetSampleDuration(out long t); void SetSampleDuration(long t);
    void GetBufferCount(out int n); void GetBufferByIndex(int i, out IMFMediaBuffer b); void ConvertToContiguousBuffer(out IMFMediaBuffer b); void AddBuffer(IMFMediaBuffer b);
  }
  [StructLayout(LayoutKind.Explicit, Size = 24)] struct PROPLONG { [FieldOffset(0)] public short vt; [FieldOffset(8)] public long v; }
  [ComImport, Guid("70ae66f2-c809-4e4f-8915-bdcb406b7993"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMFSourceReader {
    void GetStreamSelection(uint s, out bool on); void SetStreamSelection(uint s, bool on); void GetNativeMediaType(uint s, uint i, out IMFMediaType t); void GetCurrentMediaType(uint s, out IMFMediaType t);
    void SetCurrentMediaType(uint s, IntPtr none, IMFMediaType t); void SetCurrentPosition([In] ref Guid f, [In] ref PROPLONG at);
    [PreserveSig] int ReadSample(uint s, uint ctl, out uint actual, out uint flags, out long time, out IMFSample sample);
  }
  [ComImport, Guid("3137f1cd-fe5e-4805-a5d8-fb477448cb3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMFSinkWriter {
    void AddStream(IMFMediaType t, out int i); void SetInputMediaType(int i, IMFMediaType t, IMFAttributes enc); void BeginWriting(); void WriteSample(int i, IMFSample s);
    void SendStreamTick(int i, long t); void PlaceMarker(int i, IntPtr c); void NotifyEndOfSegment(int i); void Flush(int i); void DoFinalize();
  }

  // What to do to each frame. The crop is in upright pixels, as you see the video; then it's turned, then flipped.
  class Shape { public int W, H, Upright, Turn; public double Cx, Cy, Cw, Ch; public bool FlipH, FlipV; public int OutW, OutH; }

  static unsafe class Movie {
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFStartup(uint version, uint flags);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateMediaType(out IMFMediaType t);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateAttributes(out IMFAttributes a, uint n);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateMemoryBuffer(int n, out IMFMediaBuffer b);
    [DllImport("mfplat.dll", PreserveSig = false)] static extern void MFCreateSample(out IMFSample s);
    [DllImport("mfreadwrite.dll", PreserveSig = false, CharSet = CharSet.Unicode)] static extern void MFCreateSourceReaderFromURL(string url, IMFAttributes a, out IMFSourceReader r);
    [DllImport("mfreadwrite.dll", PreserveSig = false, CharSet = CharSet.Unicode)] static extern void MFCreateSinkWriterFromURL(string url, IntPtr stream, IMFAttributes a, out IMFSinkWriter w);

    static Guid Major = new Guid("48eba18e-f8c9-4687-bf11-0a74c9f96a8f"), Sub = new Guid("f7e34c9a-42e8-4714-b74b-cb29d72c35e5"), Size = new Guid("1652c33d-d6b2-4012-b834-72030849a37d"),
      Rate = new Guid("c459a2e8-3d2c-4e44-b132-fee5156c7bb0"), Pixel = new Guid("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6"), Interlace = new Guid("e2724bb8-e676-4806-b4b2-a8d6efb44ccd"),
      Bits = new Guid("20332624-fb0d-4d9e-bd0d-cbf6786c102e"), Stride = new Guid("644b4e48-1e02-4516-b0eb-c01ca9d49ac6"), Whole = new Guid("c9173739-5e56-461c-b713-46fb995cb95f"),
      Channels = new Guid("37e48bf5-645e-4c5b-89de-ada9e29b696a"), Speed = new Guid("5faeeae7-0290-4c31-9e8a-c534f68d9dba"), Depth = new Guid("f2deb57f-40fa-4764-aa33-ed4f2d1ff669"),
      Bytes = new Guid("1aab75c8-cfef-451c-ab95-ac034b8e1731"), Block = new Guid("322de230-9eeb-43bd-ab7a-ff412251541d"), Matrix = new Guid("3e23d450-2c75-4d25-a00e-b91670d12327"),
      Video = new Guid("73646976-0000-0010-8000-00AA00389B71"), Audio = new Guid("73647561-0000-0010-8000-00AA00389B71"), Rgb = new Guid("00000016-0000-0010-8000-00AA00389B71"),
      H264 = new Guid("34363248-0000-0010-8000-00AA00389B71"), Pcm16 = new Guid("00000001-0000-0010-8000-00AA00389B71"), AacKind = new Guid("00001610-0000-0010-8000-00AA00389B71"),
      Processing = new Guid("fb394f3d-ccf1-42ee-bbb3-f9b845d5681d"), Hardware = new Guid("a634a91c-822b-41b9-a494-4de4643612b0"), Container = new Guid("150ff23f-4abc-478b-ac4f-e1916fba1cca"),
      Profile = new Guid("ad76a80b-2d5c-4e0b-b375-64e520137036"),
      // What the encoder is told (codecapi.h): how to spend the bits, how often a key frame comes, frames that look
      // both ways, and care over speed.
      RateMode = new Guid("1c0608e9-370c-4710-8a58-cb6181c42423"), MeanRate = new Guid("f7222374-2144-4815-b550-a37f8e12ee52"), KeyEvery = new Guid("95f31b26-95a4-41aa-9303-246a7fc6eef1"),
      Between = new Guid("8d390aac-dc5c-4200-b57f-814d04babab2"), Care = new Guid("98332df8-03cd-476b-89fa-3f9e442dec9f"),
      Mpeg4 = new Guid("dc6cd05d-b9d0-40ef-bd35-fa622c1ab28a"), None = Guid.Empty;
    const uint VIDEO = 0xFFFFFFFC, ALL = 0xFFFFFFFE;
    const long SECOND = 10000000;

    // Four letters name each kind of video.
    static Guid Kind(string codec) { return codec == "hevc" ? new Guid("43564548-0000-0010-8000-00AA00389B71") : codec == "av1" ? new Guid("31305641-0000-0010-8000-00AA00389B71") : H264; }
    static IMFMediaType Type(Guid major, Guid sub, out IMFAttributes a) { IMFMediaType t; MFCreateMediaType(out t); a = (IMFAttributes)t; a.SetGUID(ref Major, ref major); a.SetGUID(ref Sub, ref sub); return t; }
    static long Pair(int hi, int lo) { return (long)hi << 32 | (uint)lo; }
    static void Drop(object o) { if (o != null) Marshal.ReleaseComObject(o); }

    // Which native pixels each column (or row) of the finished picture is made of. Turns and flips only ever swap
    // or reverse whole columns and rows, so the two directions can be worked out apart.
    static void Turned(int turn, ref double u, ref double v) {
      double a = u, b = v;
      if (turn == 90) { u = b; v = 1 - a; } else if (turn == 180) { u = 1 - a; v = 1 - b; } else if (turn == 270) { u = 1 - b; v = a; }
    }
    static void From(Shape s, double u, double v, out double x, out double y) {
      if (s.FlipH) u = 1 - u;
      if (s.FlipV) v = 1 - v;
      Turned(s.Turn, ref u, ref v);
      bool side = s.Upright % 180 != 0;
      u = (s.Cx + u * s.Cw) / (side ? s.H : s.W); v = (s.Cy + v * s.Ch) / (side ? s.W : s.H);
      Turned(s.Upright, ref u, ref v);
      x = u * s.W; y = v * s.H;
    }
    static int[] Edges(Shape s, bool across, bool swap) {
      int n = across ? s.OutW : s.OutH, max = across != swap ? s.W : s.H;
      var r = new int[n * 2];
      for (int i = 0; i < n; i++) {
        double x0, y0, x1, y1, k0 = (double)i / n, k1 = (double)(i + 1) / n;
        From(s, across ? k0 : 0, across ? 0 : k0, out x0, out y0); From(s, across ? k1 : 0, across ? 0 : k1, out x1, out y1);
        double a = across != swap ? x0 : y0, b = across != swap ? x1 : y1;
        int lo = Math.Max(0, Math.Min(max - 1, (int)Math.Round(Math.Min(a, b))));
        r[i * 2] = lo; r[i * 2 + 1] = Math.Max(lo + 1, Math.Min(max, (int)Math.Round(Math.Max(a, b))));
      }
      return r;
    }
    static void Draw(IntPtr from, int stride, IntPtr to, Shape s, int[] cols, int[] rows, bool swap) {
      int w = s.OutW;
      Parallel.For(0, s.OutH, delegate(int y) {
        byte* src = (byte*)from; uint* d = (uint*)to + (long)y * w;
        int r0 = rows[y * 2], r1 = rows[y * 2 + 1];
        for (int x = 0; x < w; x++) {
          int c0 = cols[x * 2], c1 = cols[x * 2 + 1];
          int x0 = swap ? r0 : c0, x1 = swap ? r1 : c1, y0 = swap ? c0 : r0, y1 = swap ? c1 : r1;
          if (x1 - x0 == 1 && y1 - y0 == 1) { d[x] = *(uint*)(src + (long)y0 * stride + x0 * 4) | 0xFF000000; continue; }
          uint b = 0, g = 0, r = 0, n = 0; // smaller: each pixel is the average of the ones it stands for
          for (int yy = y0; yy < y1; yy++) { byte* p = src + (long)yy * stride + x0 * 4; for (int xx = x0; xx < x1; xx++, p += 4) { b += p[0]; g += p[1]; r += p[2]; n++; } }
          d[x] = 0xFF000000 | (r / n) << 16 | (g / n) << 8 | b / n;
        }
      });
    }

    /// Seconds in and out. `sound` is already trimmed and at its own volume, or null.
    public static void Save(string input, string output, Shape s, double from, double to, int fps, uint bits, Pcm sound, uint soundBits, bool hardware, string codec, bool tuned) {
      MFStartup(0x00020070, 0);
      IMFSourceReader reader = null; IMFSinkWriter writer = null;
      try {
        IMFAttributes a, t;
        MFCreateAttributes(out a, 2); a.SetUINT32(ref Processing, 1);
        MFCreateSourceReaderFromURL(input, a, out reader);
        reader.SetStreamSelection(ALL, false); reader.SetStreamSelection(VIDEO, true);
        reader.SetCurrentMediaType(VIDEO, IntPtr.Zero, Type(Video, Rgb, out t));
        int stride, fw, fh; Layout(reader, out stride, out fw, out fh);
        bool edits; long late = Late(reader, input, out edits);
        if (from > 0.001 || edits) { var at = new PROPLONG { vt = 20, v = (long)(from * SECOND) + late }; reader.SetCurrentPosition(ref None, ref at); }

        MFCreateAttributes(out a, 3); a.SetUINT32(ref Hardware, hardware ? 1 : 0); a.SetGUID(ref Container, ref Mpeg4);
        MFCreateSinkWriterFromURL(output, IntPtr.Zero, a, out writer);
        int video, audio = -1;
        var o = Type(Video, Kind(codec), out t);
        t.SetUINT64(ref Size, Pair(s.OutW, s.OutH)); t.SetUINT64(ref Rate, Pair(fps, 1)); t.SetUINT64(ref Pixel, Pair(1, 1)); t.SetUINT32(ref Interlace, 2); t.SetUINT32(ref Bits, (int)bits); t.SetUINT32(ref Matrix, s.OutH >= 720 ? 1 : 2);
        if (tuned && codec == "h264") t.SetUINT32(ref Profile, 100); // High
        writer.AddStream(o, out video);
        var n = Type(Video, Rgb, out t);
        t.SetUINT64(ref Size, Pair(s.OutW, s.OutH)); t.SetUINT64(ref Rate, Pair(fps, 1)); t.SetUINT64(ref Pixel, Pair(1, 1)); t.SetUINT32(ref Interlace, 2); t.SetUINT32(ref Stride, s.OutW * 4); t.SetUINT32(ref Whole, 1);
        IMFAttributes how = null;
        if (tuned) {
          MFCreateAttributes(out how, 5);
          how.SetUINT32(ref RateMode, 2); how.SetUINT32(ref MeanRate, (int)bits); how.SetUINT32(ref KeyEvery, fps * 10); how.SetUINT32(ref Between, 2); how.SetUINT32(ref Care, 80);
        }
        writer.SetInputMediaType(video, n, how);
        if (sound != null) {
          var so = Type(Audio, AacKind, out t);
          t.SetUINT32(ref Channels, sound.Channels); t.SetUINT32(ref Speed, sound.Rate); t.SetUINT32(ref Depth, 16); t.SetUINT32(ref Bytes, (int)(soundBits / 8));
          writer.AddStream(so, out audio);
          var si = Type(Audio, Pcm16, out t);
          t.SetUINT32(ref Channels, sound.Channels); t.SetUINT32(ref Speed, sound.Rate); t.SetUINT32(ref Depth, 16); t.SetUINT32(ref Block, sound.Channels * 2); t.SetUINT32(ref Bytes, sound.Rate * sound.Channels * 2);
          writer.SetInputMediaType(audio, si, null);
        }
        writer.BeginWriting();

        bool trace = Environment.GetEnvironmentVariable("PANE_TRACE") != null;
        bool swap = (s.Turn + s.Upright) % 180 != 0;
        int[] cols = Edges(s, true, swap), rows = Edges(s, false, swap);
        long begin = (long)(from * SECOND), end = (long)(to * SECOND), step = SECOND / fps, last = -1, heard = 0, said = 0;
        while (true) {
          uint which, flags; long time; IMFSample got;
          int hr = reader.ReadSample(VIDEO, 0, out which, out flags, out time, out got);
          if (hr < 0) Marshal.ThrowExceptionForHR(hr);
          if ((flags & 0x20) != 0) Layout(reader, out stride, out fw, out fh);
          time -= late;
          if (got == null) { if ((flags & 3) != 0) break; continue; }
          try {
            if (time >= end) break;
            long now = time - begin;
            if (now + step / 2 < 0) continue; // on the way from the keyframe before
            now = Math.Max(0, now);
            if (now <= last) continue;
            last = now;
            IMFMediaBuffer inb, outb; IMFSample made; IntPtr p, q; int max, len;
            got.ConvertToContiguousBuffer(out inb);
            MFCreateMemoryBuffer(s.OutW * s.OutH * 4, out outb);
            inb.Lock(out p, out max, out len); outb.Lock(out q, out max, out len);
            if (trace) { // where the moving square is in this frame
              byte* row = (byte*)p + (long)Math.Abs(stride) * (fh / 2); long sum = 0, n2 = 0;
              for (int x = 0; x < fw; x++) if (row[x * 4 + 1] > 200) { sum += x; n2++; }
              Console.Error.Write(" " + (now * 30.0 / SECOND).ToString("0.0") + ":" + (n2 > 0 ? sum / n2 : -1));
            }
            // A picture stored bottom line first starts at its last line.
            Draw(stride < 0 ? new IntPtr(p.ToInt64() + (long)-stride * (fh - 1)) : p, stride, q, s, cols, rows, swap);
            outb.Unlock(); inb.Unlock();
            outb.SetCurrentLength(s.OutW * s.OutH * 4);
            MFCreateSample(out made); made.AddBuffer(outb); made.SetSampleTime(now); made.SetSampleDuration(step);
            if (sound != null) heard = Play(writer, audio, sound, heard, now + SECOND / 2);
            writer.WriteSample(video, made);
            Drop(made); Drop(outb); Drop(inb);
            if (now - said > SECOND / 2) { said = now; IO.Line(new Obj("progress", Math.Round((double)now / Math.Max(1, end - begin), 3))); }
          } finally { Drop(got); }
        }
        if (last < 0) throw new Stop("There’s no picture in that part of the video.");
        if (sound != null) Play(writer, audio, sound, heard, long.MaxValue / 2);
        writer.DoFinalize();
      } finally { Drop(writer); Drop(reader); }
    }
    // Windows 10 counts an edit list (iPhones and Macs write them) the wrong way, and says each picture comes later than
    // it does. By how much; reading has to start again after this when there are `edits`.
    static long Late(IMFSourceReader reader, string input, out bool edits) {
      double first = FirstPicture(input);
      edits = first >= 0;
      long late = 0;
      if (edits) {
        uint which, flags; long time; IMFSample one = null;
        for (int go = 0; go < 40 && one == null; go++) {
          if (reader.ReadSample(VIDEO, 0, out which, out flags, out time, out one) < 0 || (flags & 3) != 0) break;
          if (one != null) late = time - (long)(first * SECOND);
        }
        Drop(one);
      }
      return late < SECOND / 200 || late > SECOND ? 0 : late;
    }
    // The same in seconds, for the parts of Windows that hand out single frames.
    public static double Late(string input) {
      if (FirstPicture(input) < 0) return 0;
      IMFSourceReader reader = null;
      try {
        IMFAttributes a, t; bool edits;
        MFStartup(0x00020070, 0);
        MFCreateAttributes(out a, 2); a.SetUINT32(ref Processing, 1);
        MFCreateSourceReaderFromURL(input, a, out reader);
        reader.SetStreamSelection(ALL, false); reader.SetStreamSelection(VIDEO, true);
        reader.SetCurrentMediaType(VIDEO, IntPtr.Zero, Type(Video, Rgb, out t));
        return Late(reader, input, out edits) / (double)SECOND;
      } catch (Exception) { return 0; } finally { Drop(reader); }
    }
    // When the first picture of an MP4 or MOV with an edit list comes, in seconds; -1 for a file without one.
    static double FirstPicture(string path) {
      try {
        byte[] b = null;
        using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
          var h = new byte[16];
          for (long at = 0; at + 8 <= f.Length;) {
            f.Position = at; if (f.Read(h, 0, 16) < 8) return -1;
            long size = U32(h, 0); if (size == 1) size = U32(h, 8) << 32 | U32(h, 12); else if (size == 0) size = f.Length - at;
            if (size < 8) return -1;
            if (Name(h, 4) == "moov") { if (size > 200000000) return -1; b = new byte[size]; f.Position = at; for (int n = 0; n < b.Length;) { int got = f.Read(b, n, b.Length - n); if (got <= 0) return -1; n += got; } break; }
            at += size;
          }
        }
        if (b == null) return -1;
        int stop = b.Length;
        for (int trak = 8; trak + 8 <= stop; trak += Math.Max(8, (int)U32(b, trak))) {
          if (Name(b, trak + 4) != "trak") continue;
          int hdlr = Box(b, trak, "mdia", "hdlr"), mdhd = Box(b, trak, "mdia", "mdhd"), elst = Box(b, trak, "edts", "elst"), ctts = Box(b, trak, "mdia", "minf", "stbl", "ctts");
          if (hdlr < 0 || Name(b, hdlr + 16) != "vide") continue;
          if (elst < 0 || mdhd < 0 || U32(b, elst + 12) != 1) return -1;
          bool wide = b[elst + 8] == 1;
          long starts = wide ? U32(b, elst + 24) << 32 | U32(b, elst + 28) : (int)U32(b, elst + 20), speed = U32(b, mdhd + (b[mdhd + 8] == 1 ? 28 : 20));
          if (starts < 0 || speed == 0) return -1;
          long shown = ctts >= 0 && U32(b, ctts + 12) > 0 ? (int)U32(b, ctts + 20) : 0;
          return Math.Max(0, shown - starts) / (double)speed;
        }
      } catch (Exception x) { if (x is OutOfMemoryException) throw; }
      return -1;
    }
    static long U32(byte[] b, int at) { return (long)b[at] << 24 | (long)b[at + 1] << 16 | (long)b[at + 2] << 8 | b[at + 3]; }
    static string Name(byte[] b, int at) { return System.Text.Encoding.ASCII.GetString(b, at, 4); }
    static int Box(byte[] b, int at, params string[] names) {
      foreach (var name in names) {
        int end = Math.Min(b.Length, at + (int)U32(b, at)), found = -1;
        for (int x = at + 8; x + 8 <= end; x += Math.Max(8, (int)U32(b, x))) if (Name(b, x + 4) == name) { found = x; break; }
        if (found < 0) return -1;
        at = found;
      }
      return at;
    }
    static void Layout(IMFSourceReader r, out int stride, out int w, out int h) {
      IMFMediaType now; r.GetCurrentMediaType(VIDEO, out now);
      var a = (IMFAttributes)now; long size; a.GetUINT64(ref Size, out size);
      w = (int)(size >> 32); h = (int)(size & 0xFFFFFFFF);
      if (a.GetUINT32(ref Stride, out stride) < 0 || stride == 0) stride = -w * 4; // what RGB means when nothing's said
    }
    // Sound goes in a little ahead of the picture, so neither waits on the other.
    static long Play(IMFSinkWriter w, int stream, Pcm s, long heard, long until) {
      int block = s.Channels * 2; long all = s.Data.Length / block;
      while (heard < all && heard * SECOND / s.Rate < until) {
        int n = (int)Math.Min(s.Rate / 4, all - heard);
        IMFMediaBuffer b; IMFSample m; IntPtr p; int max, len;
        MFCreateMemoryBuffer(n * block, out b); b.Lock(out p, out max, out len); Marshal.Copy(s.Data, (int)(heard * block), p, n * block); b.Unlock(); b.SetCurrentLength(n * block);
        MFCreateSample(out m); m.AddBuffer(b); m.SetSampleTime(heard * SECOND / s.Rate); m.SetSampleDuration((long)n * SECOND / s.Rate);
        w.WriteSample(stream, m); Drop(m); Drop(b);
        heard += n;
      }
      return heard;
    }
  }
}
