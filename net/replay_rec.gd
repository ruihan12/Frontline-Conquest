## Server-side match recording (owner roadmap 2026-12-07): the packets one viewer of the match received, framed and
## zstd-packed in chunks, written to a file as the match runs (bounded memory). Playing it back means feeding the
## packets, in order, to a client (net/mp_client.gd), pacing them by their S_TICK marks.
##
## File: "FCR1", then chunks of [u32 packed size][u32 raw size][zstd bytes]; a raw chunk is a run of
## [u32 packet length][packet bytes]. `read_all` returns the packets; the file is closed by finish().
extends RefCounted

const MAGIC := "FCR1"
const CHUNK_RAW := 192 * 1024
const MAX_BYTES := 40 * 1024 * 1024   # the account service refuses more than 48 MB
const S_TICK := 22                    # net/mp_host.gd

var path := ""
var ticks := 0
var packets := 0
var truncated := false
var bytes := 0
var _f: FileAccess = null
var _buf := PackedByteArray()


func open(p: String) -> bool:
	path = p
	_f = FileAccess.open(p, FileAccess.WRITE)
	if _f == null:
		return false
	_f.store_buffer(MAGIC.to_ascii_buffer())
	bytes = 4
	return true


func active() -> bool:
	return _f != null


func add(pkt: PackedByteArray) -> void:
	if _f == null or pkt.is_empty():
		return
	var n := _buf.size()
	_buf.resize(n + 4)
	_buf.encode_u32(n, pkt.size())
	_buf.append_array(pkt)
	packets += 1
	if pkt[0] == S_TICK and pkt.size() >= 5:
		ticks = pkt.decode_u32(1)
	if _buf.size() >= CHUNK_RAW:
		_flush()


func _flush() -> void:
	if _f == null or _buf.is_empty():
		return
	var packed := _buf.compress(FileAccess.COMPRESSION_ZSTD)
	_f.store_32(packed.size())
	_f.store_32(_buf.size())
	_f.store_buffer(packed)
	bytes += 8 + packed.size()
	_buf = PackedByteArray()
	if bytes > MAX_BYTES:  # too long a match: keep what is there, the viewer ends where the file ends
		truncated = true
		_f.close()
		_f = null


## Closes the file. Returns {path, size, ticks, packets, truncated}.
func finish() -> Dictionary:
	_flush()
	if _f != null:
		_f.close()
		_f = null
	return {"path": path, "size": bytes, "ticks": ticks, "packets": packets, "truncated": truncated}


## Throws the recording away (the match was abandoned).
func discard() -> void:
	_buf = PackedByteArray()
	if _f != null:
		_f.close()
		_f = null
	if path != "" and FileAccess.file_exists(path):
		DirAccess.remove_absolute(path)


## The packets of a recording file's bytes (an Array of PackedByteArray); [] when it is not one.
static func read_all(data: PackedByteArray) -> Array:
	var out := []
	if data.size() < 4 or data.slice(0, 4).get_string_from_ascii() != MAGIC:
		return out
	var i := 4
	while i + 8 <= data.size():
		var plen := data.decode_u32(i)
		var rlen := data.decode_u32(i + 4)
		i += 8
		if plen <= 0 or i + plen > data.size() or rlen <= 0 or rlen > CHUNK_RAW * 4:
			break
		var raw := data.slice(i, i + plen).decompress(rlen, FileAccess.COMPRESSION_ZSTD)
		i += plen
		var j := 0
		while j + 4 <= raw.size():
			var n := raw.decode_u32(j)
			j += 4
			if n <= 0 or j + n > raw.size():
				break
			out.append(raw.slice(j, j + n))
			j += n
	return out
