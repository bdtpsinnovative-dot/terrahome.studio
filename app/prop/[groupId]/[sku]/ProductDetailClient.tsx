"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation" 
import dynamic from "next/dynamic"
import { CheckCircle2, MapPin, Navigation, MessageCircle } from "lucide-react"
// ⚡ 1. นำเข้า Supabase Client
import { createClient, getSafeSession } from '@/src/supabase/client'
import { trackAnalyticsCta } from '@/app/components/AnalyticsTracker'
import MessengerInquiryButton from '@/app/components/MessengerInquiryButton'

const BranchMap = dynamic(() => import('./BranchMap'), { 
  ssr: false, 
  loading: () => (
    <div className="w-full h-[350px] mt-4 bg-[#F2EFE9] flex flex-col items-center justify-center text-[#84492C] text-[10px] uppercase tracking-widest animate-pulse rounded-[2px]">
      <MapPin className="w-6 h-6 mb-2 opacity-50" />
      Loading Map...
    </div>
  )
})

function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLon = (lon2 - lon1) * Math.PI / 180
  const a = 
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

import CollectionCard from "../../CollectionCard" // ⚡ Import CollectionCard

function analyticsTrackingUrl() {
  const url = new URL(window.location.href)
  const allowedKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'category', 'filter', 'branch']
  const query = new URLSearchParams()
  for (const key of allowedKeys) {
    const value = url.searchParams.get(key)
    if (value) query.set(key, value.slice(0, 200))
  }
  return `${url.origin}${url.pathname}${query.toString() ? `?${query.toString()}` : ''}`
}

type GalleryImage = { src: string; sort: number }

function getProductGalleryImages(product: { image_url?: unknown; specs?: unknown }): string[] {
  const mainImage = typeof product.image_url === 'string' ? product.image_url.trim() : ''
  const storedImages =
    typeof product.specs === 'object' &&
    product.specs !== null &&
    Array.isArray((product.specs as { images?: unknown }).images)
      ? (product.specs as { images: unknown[] }).images
      : []

  const extraImages = storedImages
    .map((image, index) => {
      const value = typeof image === 'object' && image !== null
        ? (image as { path?: unknown; sort?: unknown })
        : {}
      const src = typeof value.path === 'string' ? value.path.trim() : ''
      return { src, sort: Number(value.sort) || index + 1 }
    })
    .filter((image): image is GalleryImage => Boolean(image.src))
    .sort((a, b) => a.sort - b.sort)
    .map(image => image.src)

  return Array.from(new Set([mainImage, ...extraImages].filter(Boolean)))
}

export default function ProductDetailClient({
  groupProducts,
  currentGroupId,
  initialSku,
  recommendedCollections: initialRecommendedCollections,
  productSup,
}: {
  groupProducts: any[]
  currentGroupId: string
  initialSku: string
  recommendedCollections?: any[]
  productSup?: string | null
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const branchParam = searchParams.get('branch')
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(branchParam || null)
  const supabase = createClient() // ⚡ เรียกใช้ Supabase

  useEffect(() => {
    if (branchParam !== null) {
      setSelectedBranchId(branchParam)
    }
  }, [branchParam])
  
  const [activeProduct, setActiveProduct] = useState(() => {
    return groupProducts.find(p => p.sku === initialSku) || groupProducts[0]
  })
  const [selectedImageIndex, setSelectedImageIndex] = useState(0)
  const [isInquiryOpen, setIsInquiryOpen] = useState(false)
  const [recommendedCollections, setRecommendedCollections] = useState<any[]>(
    () => initialRecommendedCollections || []
  )

  useEffect(() => {
    if (initialRecommendedCollections && initialRecommendedCollections.length > 0) return
    let cancelled = false

    const fetchRecommendations = async () => {
      try {
        const productId = Number(activeProduct?.id)
        let relatedRank = new Map<number, number>()

        if (Number.isSafeInteger(productId)) {
          const { data: relatedScores } = await supabase.rpc('get_prop_related_products', {
            current_product_id: productId,
            limit_count: 8,
          })
          ;(relatedScores || []).forEach((item: any, index: number) => {
            const pid = Number(item.product_id)
            if (Number.isSafeInteger(pid)) relatedRank.set(pid, index)
          })
        }

        const relatedProductIds = Array.from(relatedRank.keys())
        let recs: any[] = []

        if (relatedProductIds.length > 0) {
          const { data: relatedCollectionsRaw } = await supabase
            .from("collection_groups")
            .select(`id, name, cover_image_url, product_sup, products!inner ( id, sku, name, image_url, price, status, category_id, stock ( branch_id, qty ) )`)
            .ilike("tag", "%prop%")
            .eq("products.category_id", "prop")
            .in("products.id", relatedProductIds)
            .limit(8)

          recs = (relatedCollectionsRaw || [])
            .filter((collection: any) => String(collection.id) !== String(currentGroupId))
            .map((collection: any) => {
              const products = (collection.products || [])
                .filter((p: any) => (p.status === 'active' || !p.status) && relatedRank.has(Number(p.id)))
                .sort((a: any, b: any) => (relatedRank.get(Number(a.id)) ?? Infinity) - (relatedRank.get(Number(b.id)) ?? Infinity))
              return { ...collection, products }
            })
            .filter((collection: any) => collection.products.length > 0)
            .sort((a: any, b: any) => (relatedRank.get(Number(a.products[0].id)) ?? Infinity) - (relatedRank.get(Number(b.products[0].id)) ?? Infinity))
        }

        if (recs.length === 0 && productSup) {
          const { data: fallbackCollectionsRaw } = await supabase
            .from("collection_groups")
            .select(`id, name, cover_image_url, product_sup, products!inner ( id, sku, name, image_url, price, status, category_id, stock ( branch_id, qty ) )`)
            .ilike("tag", "%prop%")
            .eq("products.category_id", "prop")
            .eq("product_sup", productSup)
            .neq("id", currentGroupId)
            .order("created_at", { ascending: false })
            .limit(8)

          recs = (fallbackCollectionsRaw || [])
            .map((collection: any) => ({
              ...collection,
              products: (collection.products || []).filter((p: any) => p.status === 'active' || !p.status),
            }))
            .filter((collection: any) => collection.products.length > 0)
        }

        if (!cancelled) {
          setRecommendedCollections(recs)
        }
      } catch (err) {
        console.warn('[ProductDetailClient] Failed to load recommendations:', err)
      }
    }

    fetchRecommendations()
    return () => {
      cancelled = true
    }
  }, [activeProduct?.id, currentGroupId, initialRecommendedCollections, productSup, supabase])

  const getDiscountedPrice = (product: any) => {
    const originalPrice = Number(product?.price || 0)
    const discountValue = Number(product?.discount_value)
    const discountType = product?.discount_type

    if (!Number.isFinite(originalPrice) || originalPrice <= 0) return null
    if (!Number.isFinite(discountValue) || discountValue <= 0 || !discountType) return originalPrice

    if (discountType === 'PERCENT') return originalPrice * (1 - (discountValue / 100))
    if (discountType === 'FIXED') return Math.max(0, originalPrice - discountValue)
    return originalPrice
  }

  const [showStock, setShowStock] = useState(false)
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null)
  const [loadingLocation, setLoadingLocation] = useState(false)
  
  const [selectedBranch, setSelectedBranch] = useState<{ lat: number; lng: number; timestamp: number } | null>(null)

  // ⚡ 2. State สำหรับปุ่ม Add to Cart
  const [isAddingToCart, setIsAddingToCart] = useState(false)
  const [addedSuccess, setAddedSuccess] = useState(false)
  const trackedViewsRef = useRef<Set<number>>(new Set())
  const pendingViewsRef = useRef<Set<number>>(new Set())
  const previousProductRef = useRef<number | null>(null)

  useEffect(() => {
    const productId = Number(activeProduct?.id)
    if (!Number.isSafeInteger(productId) || trackedViewsRef.current.has(productId) || pendingViewsRef.current.has(productId)) return

    if (previousProductRef.current !== null && previousProductRef.current !== productId) {
      window.dispatchEvent(new CustomEvent('prop-product-selected', { detail: { productId, sku: activeProduct?.sku || String(productId) } }))
    }
    previousProductRef.current = productId

    pendingViewsRef.current.add(productId)
    const payload = JSON.stringify({
      event_type: 'product_view',
      product_id: productId,
      collection_group_id: currentGroupId,
      page_type: 'product',
      page_path: window.location.pathname,
      page_entity_id: activeProduct?.sku || String(productId),
      tracking_url: analyticsTrackingUrl(),
      metadata: {
        path: window.location.pathname,
      },
    })

    const sendViewEvent = async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await fetch('/api/algorithm/events', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: payload,
            credentials: 'same-origin',
            cache: 'no-store',
            keepalive: true,
          })

          if (!response.ok) throw new Error(`product_view returned ${response.status}`)

          trackedViewsRef.current.add(productId)
          pendingViewsRef.current.delete(productId)
          return
        } catch (error) {
          if (attempt === 1 && process.env.NODE_ENV !== 'production') {
            console.warn('[algorithm-events] product_view was not recorded', error)
          }
          if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 400))
        }
      }

      pendingViewsRef.current.delete(productId)
    }

    void sendViewEvent()
  }, [activeProduct?.id, activeProduct?.sku, currentGroupId])

  const handleSelectProduct = (product: any) => {
    setActiveProduct(product)
    setSelectedImageIndex(0)
    setShowStock(false)
    const branchParamStr = selectedBranchId ? `?branch=${encodeURIComponent(selectedBranchId)}` : ""
    const newPath = `/prop/${encodeURIComponent(currentGroupId)}/${encodeURIComponent(product.sku)}${branchParamStr}`
    
    window.history.replaceState(null, "", newPath)
  }

  const handleGetLocation = () => {
    if (!navigator.geolocation) {
      alert("เบราว์เซอร์ของคุณไม่รองรับการระบุตำแหน่งครับ")
      return
    }
    setLoadingLocation(true)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserLocation([position.coords.latitude, position.coords.longitude])
        setLoadingLocation(false)
      },
      (error) => {
        console.error(error)
        alert("ไม่สามารถดึงตำแหน่งได้ โปรดเปิดสิทธิ์เข้าถึงพิกัดในเบราว์เซอร์ก่อนนะครับ")
        setLoadingLocation(false)
      },
      { enableHighAccuracy: true }
    )
  }

  // คำนวณสต็อกรวมทั้งหมดของสินค้าชิ้นที่เปิดดูอยู่
  const totalStock = activeProduct.stock?.reduce((sum: number, s: any) => sum + Number(s.qty), 0) || 0
  const outOfStock = totalStock <= 0

  // ข้อมูลสาขาที่เลือก (ถ้ามี)
  const selectedBranchStock = selectedBranchId
    ? activeProduct.stock?.find((s: any) => 
        String(s.branches?.id) === String(selectedBranchId) || 
        String(s.branches?.branch_code) === String(selectedBranchId)
      )
    : null

  const branchHasDiscount = Boolean(selectedBranchStock?.discount_value && Number(selectedBranchStock.discount_value) > 0)

  const isSelectedBranchSpecial = selectedBranchId
    ? (branchHasDiscount ? Boolean(selectedBranchStock?.is_branch_special) : false)
    : Boolean(activeProduct?.is_branch_special)

  const specialBranchName = selectedBranchId
    ? (branchHasDiscount ? selectedBranchStock?.branches?.branch_name : null)
    : activeProduct?.special_branch_name

  // ส่วนลดและราคาที่จะแสดง:
  // - หากเลือกสาขาอยู่ ให้แสดงส่วนลด/ราคาของสาขานั้นเท่านั้น (ถ้าสาขานั้นไม่มีโปรเฉพาะและไม่มี Global Discount ให้แสดงราคาปกติ)
  // - หากไม่ได้เลือกสาขา (All stores) ให้แสดงโปรโมชั่นที่ดีที่สุดของสินค้า
  let displayDiscountValue: number | null = null
  let displayDiscountType: string | null = null
  let displayDiscountedPrice: number | null = null

  if (selectedBranchId) {
    if (branchHasDiscount && selectedBranchStock) {
      displayDiscountValue = Number(selectedBranchStock.discount_value)
      displayDiscountType = selectedBranchStock.discount_type
      displayDiscountedPrice = Number(selectedBranchStock.discounted_price)
    } else if (!selectedBranchStock && !activeProduct?.is_branch_special && activeProduct?.discount_value && activeProduct.discount_value > 0) {
      displayDiscountValue = Number(activeProduct.discount_value)
      displayDiscountType = activeProduct.discount_type
      displayDiscountedPrice = getDiscountedPrice(activeProduct)
    }
  } else if (activeProduct?.discount_value && activeProduct.discount_value > 0) {
    displayDiscountValue = Number(activeProduct.discount_value)
    displayDiscountType = activeProduct.discount_type
    displayDiscountedPrice = getDiscountedPrice(activeProduct)
  }

  const hasDisplayDiscount = displayDiscountValue !== null && Number.isFinite(displayDiscountValue) && displayDiscountValue > 0 && Boolean(displayDiscountType)

  // ⚡ 3. ฟังก์ชันเพิ่มสินค้าลงตะกร้า
  const handleAddToCart = async () => {
    try {
      trackAnalyticsCta('add_to_cart', { product_id: activeProduct.id, price: activeProduct.price })
      setIsAddingToCart(true)

      // เช็คว่าล็อกอินหรือยัง
      const session = await getSafeSession()
      
      if (!session) {
        alert("กรุณาเข้าสู่ระบบก่อนเพิ่มสินค้าลงตะกร้านะครับ")
        router.push('/login')
        return
      }

      // ตรวจสอบว่าในตะกร้ามีสินค้านี้อยู่แล้วหรือเปล่า
      const { data: existingItem, error: fetchError } = await supabase
        .from('cart_items')
        .select('*')
        .eq('user_id', session.user.id)
        .eq('product_id', activeProduct.id)
        .maybeSingle()

      if (existingItem) {
        // ถ้ามีแล้ว เช็คว่าถ้าบวกเพิ่มอีก 1 จะเกินสต็อกไหม
        if (existingItem.quantity >= totalStock) {
          alert(`ขออภัยครับ สินค้านี้มีสต็อกคงเหลือ ${totalStock} ชิ้น (คุณเพิ่มลงตะกร้าเต็มจำนวนแล้ว)`)
          setIsAddingToCart(false)
          return
        }

        // อัปเดตจำนวน +1
        const { error: updateError } = await supabase
          .from('cart_items')
          .update({ quantity: existingItem.quantity + 1 })
          .eq('id', existingItem.id)
          
        if (updateError) throw updateError
      } else {
        // ถ้ายังไม่มีในตะกร้า ให้สร้างแถวใหม่ (insert)
        const { error: insertError } = await supabase
          .from('cart_items')
          .insert({
            user_id: session.user.id,
            product_id: activeProduct.id,
            quantity: 1
          })
          
        if (insertError) throw insertError
      }

      // โชว์แอนิเมชันติ๊กถูก 2 วินาที
      setAddedSuccess(true)
      setTimeout(() => setAddedSuccess(false), 2000)

    } catch (error: any) {
      console.error("Error adding to cart:", error)
      alert("เกิดข้อผิดพลาดในการเพิ่มสินค้าลงตะกร้า โปรดลองอีกครั้งครับ")
    } finally {
      setIsAddingToCart(false)
    }
  }

  const specs = activeProduct.specs || {}
  const galleryImages = getProductGalleryImages(activeProduct)
  const selectedImage = galleryImages[selectedImageIndex] || galleryImages[0]
  
  let activeStock = activeProduct.stock?.filter((s: any) => s.qty > 0).map((s: any) => {
    if (userLocation && s.branches?.latitude && s.branches?.longitude) {
      const dist = calculateDistance(
        userLocation[0],
        userLocation[1],
        Number(s.branches.latitude),
        Number(s.branches.longitude)
      )
      return { ...s, distance: dist }
    }
    return { ...s, distance: null }
  }) || []

  if (userLocation) {
    activeStock.sort((a: any, b: any) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
  }

  return (
    <div data-prop-product-id={String(activeProduct.id)} className="relative min-h-screen bg-[#EAE7E0] text-[#3A3835] font-sans selection:bg-[#C8A97E]/20 flex flex-col">
      <div className="max-w-[1600px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 flex-1 items-stretch pt-24 pb-8 lg:pt-28 border-b border-[#D5D2CA]/70">
        
        {/* 🌟 ฝั่งซ้าย: รูปสินค้าหลักขยายใหญ่ ชิดซ้าย ขวา บน เต็มคอลัมน์ สไตล์ Luxury Studio Grid */}
        <div className="lg:col-span-6 lg:border-r border-[#D5D2CA]/70 flex flex-col lg:sticky lg:top-28 self-start">
          <div className="w-full aspect-square bg-[#EAE7E0] relative overflow-hidden group">
            {outOfStock && (
              <div className="absolute top-4 right-4 z-20">
                <span className="bg-[#DC2626] text-white text-[9px] font-bold uppercase tracking-widest px-2.5 py-1 rounded-xs shadow-xs">
                  OUT OF STOCK
                </span>
              </div>
            )}
            {selectedImage ? (
              <img 
                src={selectedImage}
                alt={activeProduct.name} 
                title={activeProduct.name} 
                key={`${activeProduct.id}-${selectedImage}`}
                className="w-full h-full absolute inset-0 object-cover mix-blend-multiply transition-transform duration-700 group-hover:scale-105"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-[#8C8A86] uppercase tracking-[0.2em] text-xs">
                No Image
              </div>
            )}
          </div>
          {galleryImages.length > 1 && (
            <div className="p-4 lg:p-6 border-t border-[#D5D2CA]/70 flex gap-2.5 overflow-x-auto pb-2" aria-label="Product image gallery">
              {galleryImages.map((image, index) => (
                <button
                  key={image}
                  type="button"
                  onClick={() => setSelectedImageIndex(index)}
                  aria-label={`View product image ${index + 1}`}
                  aria-pressed={selectedImage === image}
                  className={`relative h-20 w-16 shrink-0 overflow-hidden rounded-[2px] border bg-[#EAE7E0] transition-colors ${
                    selectedImage === image
                      ? 'border-[#84492C] ring-1 ring-[#84492C]/40'
                      : 'border-[#3A3835]/10 hover:border-[#84492C]/50'
                  }`}
                >
                  <img
                    src={image}
                    alt={`${activeProduct.name} - image ${index + 1}`}
                    className="h-full w-full object-cover mix-blend-multiply"
                  />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 🌟 ฝั่งขวา: รายละเอียดสินค้า สเปก และคอลเลกชัน */}
        <div className="lg:col-span-6 p-6 lg:p-12 xl:p-16 flex flex-col gap-6">
          
          <div>
            <h1 className="font-serif text-2xl lg:text-[2.1rem] uppercase tracking-wide leading-snug text-[#3A3835]">
              {activeProduct.name}
            </h1>
            {outOfStock ? (
              <div className="mt-3 flex items-center gap-2.5">
                <span className="bg-[#DC2626] text-white text-[10px] font-bold tracking-[0.2em] uppercase px-2.5 py-1 rounded-xs shadow-xs">
                  OUT OF STOCK
                </span>
                {Number(activeProduct.price) > 0 && (
                  <span className="text-[12px] font-medium tracking-[0.1em] text-[#8C8A86] font-mono">
                    THB {Number(activeProduct.price).toLocaleString()}
                  </span>
                )}
              </div>
            ) : hasDisplayDiscount && displayDiscountedPrice !== null ? (
              <div className="mt-3 flex items-center gap-3 flex-wrap">
                {isSelectedBranchSpecial && (
                  <span className="bg-[#84492C] text-white text-[8.5px] font-bold tracking-[0.15em] uppercase px-2 py-0.5 rounded-xs shadow-xs">
                    {specialBranchName ? `${specialBranchName} SPECIAL` : 'STORE SPECIAL'}
                  </span>
                )}
                <span className="text-[9px] font-bold tracking-[0.2em] uppercase text-[#DC2626]">
                  {displayDiscountType === 'PERCENT' ? `-${displayDiscountValue}%` : `-฿${displayDiscountValue}`}
                </span>
                <span className="text-[10px] text-[#8C8A86] line-through tracking-[0.12em] uppercase font-mono">
                  THB {Number(activeProduct.price).toLocaleString()}
                </span>
                <p className="text-[13px] font-medium tracking-[0.12em] text-[#84492C] font-mono">
                  THB {Number(displayDiscountedPrice).toLocaleString()}
                </p>
                {selectedBranchId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBranchId(null)
                      const newPath = `/prop/${encodeURIComponent(currentGroupId)}/${encodeURIComponent(activeProduct.sku)}`
                      window.history.replaceState(null, "", newPath)
                    }}
                    className="text-[9px] tracking-wider text-[#8C8A86] hover:text-[#84492C] underline ml-1 cursor-pointer"
                    title="Clear branch filter and view featured price"
                  >
                    (Show all stores)
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-3 flex-wrap">
                <p className="text-[13px] font-medium tracking-[0.12em] text-[#84492C] font-mono">
                  {activeProduct.price > 0 ? `THB ${Number(activeProduct.price).toLocaleString()}` : 'POA'}
                </p>
                {selectedBranchId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBranchId(null)
                      const newPath = `/prop/${encodeURIComponent(currentGroupId)}/${encodeURIComponent(activeProduct.sku)}`
                      window.history.replaceState(null, "", newPath)
                    }}
                    className="text-[9px] tracking-wider text-[#8C8A86] hover:text-[#84492C] underline ml-1 cursor-pointer"
                  >
                    (Show all stores)
                  </button>
                )}
              </div>
            )}

            <div className="mt-10 py-6 border-y border-[#3A3835]/10 grid grid-cols-4 text-center text-xs divide-x divide-[#3A3835]/10 max-w-xl">
              <div>
                <span className="block text-[8px] uppercase tracking-[0.2em] text-[#8C8A86] mb-1.5">MATERIAL</span>
                <span className="font-medium text-[10px] text-[#3A3835]">{specs.material || '-'}</span>
              </div>
              <div>
                <span className="block text-[8px] uppercase tracking-[0.2em] text-[#8C8A86] mb-1.5">WIDTH</span>
                <span className="font-medium text-[10px] text-[#3A3835]">{specs.width_cm || '-'} cm</span>
              </div>
              <div>
                <span className="block text-[8px] uppercase tracking-[0.2em] text-[#8C8A86] mb-1.5">DEPTH</span>
                <span className="font-medium text-[10px] text-[#3A3835]">{specs.length_cm || '-'} cm</span>
              </div>
              <div>
                <span className="block text-[8px] uppercase tracking-[0.2em] text-[#8C8A86] mb-1.5">HEIGHT</span>
                <span className="font-medium text-[10px] text-[#3A3835]">{specs.thickness_cm || '-'} cm</span>
              </div>
            </div>

            <div className="mt-8 max-w-xl">
              <button 
                onClick={() => {
                  trackAnalyticsCta(showStock ? 'close_stock_availability' : 'open_stock_availability', { product_id: activeProduct.id })
                  setShowStock(!showStock)
                }}
                className="w-full flex items-center justify-between py-4 border-b border-[#3A3835]/10 group"
              >
                <div className="flex items-center gap-2 text-[9px] uppercase tracking-[0.15em] font-bold text-[#3A3835] group-hover:text-[#84492C] transition-colors">
                  <MapPin className="w-3.5 h-3.5" />
                  IN-STORE AVAILABILITY & MAP
                </div>
                <span className="text-[#8C8A86] text-lg font-light group-hover:text-[#84492C] transition-colors">
                  {showStock ? '−' : '+'}
                </span>
              </button>

              <div className={`overflow-hidden transition-all duration-700 ease-in-out ${showStock ? 'max-h-[1200px] mt-4 opacity-100' : 'max-h-0 opacity-0'}`}>
                
                {activeStock.length > 0 && !userLocation && (
                  <button
                    onClick={handleGetLocation}
                    disabled={loadingLocation}
                    className="mb-4 w-full text-left text-[9px] font-bold text-[#84492C] hover:text-[#3A3835] transition-colors uppercase tracking-[0.15em] flex items-center gap-1.5 py-1"
                  >
                    <Navigation className={`w-3 h-3 ${loadingLocation ? 'animate-spin' : ''}`} />
                    {loadingLocation ? 'CALCULATING...' : 'CALCULATE DISTANCE FROM YOUR LOCATION'}
                  </button>
                )}

                <div className="bg-[#F2EFE9]/50 p-2 rounded-sm border border-[#3A3835]/5 flex flex-col gap-1.5">
                  {activeStock.length > 0 ? (
                    activeStock.map((s: any, idx: number) => {
                      const isSelected = selectedBranchId && String(s.branches?.id) === String(selectedBranchId)
                      return (
                        <div 
                          key={idx} 
                          onClick={() => {
                            const newBranchId = isSelected ? null : String(s.branches?.id)
                            setSelectedBranchId(newBranchId)
                            const branchParamStr = newBranchId ? `?branch=${encodeURIComponent(newBranchId)}` : ""
                            const newPath = `/prop/${encodeURIComponent(currentGroupId)}/${encodeURIComponent(activeProduct.sku)}${branchParamStr}`
                            window.history.replaceState(null, "", newPath)
                            if (s.branches?.latitude && s.branches?.longitude) {
                              setSelectedBranch({
                                lat: Number(s.branches.latitude),
                                lng: Number(s.branches.longitude),
                                timestamp: Date.now()
                              })
                            }
                          }}
                          className={`flex justify-between items-center text-[10px] uppercase tracking-wider p-3 rounded-sm cursor-pointer transition-all duration-300 border ${
                            isSelected
                              ? 'bg-white border-[#84492C] ring-1 ring-[#84492C]/40 shadow-xs'
                              : 'border-transparent hover:bg-white/60 hover:border-[#3A3835]/10'
                          }`}
                        >
                          <div className="flex flex-col gap-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`font-medium tracking-[0.1em] ${isSelected ? 'text-[#84492C] font-semibold' : 'text-[#3A3835]'}`}>
                                {s.branches?.branch_name || 'Unknown Branch'}
                              </span>
                              {s.is_branch_special && (
                                <span className="bg-[#84492C] text-white text-[8px] font-bold tracking-wider px-1.5 py-0.5 rounded-xs">
                                  SPECIAL -{s.discount_value}{s.discount_type === 'PERCENT' ? '%' : '฿'}
                                </span>
                              )}
                            </div>
                            {s.distance !== null && (
                              <span className="text-[8.5px] text-[#84492C] font-medium flex items-center gap-1">
                                <MapPin className="w-2.5 h-2.5" /> {s.distance.toFixed(1)} km away
                              </span>
                            )}
                          </div>
                          
                          <div className="flex items-center gap-4">
                            {s.is_branch_special && s.discounted_price !== undefined ? (
                              <div className="flex flex-col items-end">
                                <span className="text-[8px] text-[#8C8A86] line-through font-mono">
                                  THB {Number(activeProduct.price).toLocaleString()}
                                </span>
                                <span className="text-[#84492C] font-mono font-bold text-[11px]">
                                  THB {Number(s.discounted_price).toLocaleString()}
                                </span>
                              </div>
                            ) : null}

                            <div className="flex items-center gap-2">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#84492C]"></span>
                              <span className="font-mono text-[#3A3835] font-semibold">{s.qty} in stock</span>
                            </div>
                            
                            <a
                              href={`https://www.google.com/maps/dir/?api=1&destination=${s.branches.latitude},${s.branches.longitude}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()} 
                              title={`Get directions to ${s.branches.branch_name} branch on Google Maps`}
                              data-analytics-event="open_directions"
                              className="text-[#8C8A86] hover:text-[#84492C] p-1 rounded-sm transition-colors"
                            >
                              <Navigation className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        </div>
                      )
                    })
                  ) : (
                    <div className="text-center text-[9px] text-[#84492C] uppercase tracking-[0.2em] py-5 flex flex-col items-center gap-1 font-semibold">
                      <span>OUT OF STOCK</span>
                    </div>
                  )}
                </div>

                {activeStock.length > 0 && (
                  <BranchMap 
                    activeStock={activeStock} 
                    productImage={activeProduct.image_url} 
                    productName={activeProduct.name}
                    userLocation={userLocation}
                    setUserLocation={setUserLocation}
                    selectedBranch={selectedBranch}
                  />
                )}

              </div>
            </div>
          </div>

          {groupProducts.length > 1 && (
            <div className="mt-4">
              <div className="mb-6">
                <span className="text-[#84492C] text-[8px] uppercase tracking-[0.2em] font-bold block mb-1">
                  COMPLETE THE SET
                </span>
                <h2 className="font-serif text-lg uppercase tracking-wider text-[#3A3835]">
                  COLLECTION ITEMS
                </h2>
              </div>

              <div className="flex flex-row gap-5 overflow-x-auto pb-4 pt-1 snap-x snap-mandatory [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                {groupProducts.map((item) => {
                  const isActive = item.sku === activeProduct.sku
                  
                  return (
                    <div 
                      key={item.id}
                      onClick={() => handleSelectProduct(item)}
                      className={`snap-start min-w-[120px] max-w-[120px] flex flex-col group transition-all duration-300 cursor-pointer`}
                    >
                      <div className={`w-full aspect-[4/5] mb-3 relative overflow-hidden flex flex-col items-center justify-center rounded-[2px] transition-colors duration-300 ${
                        isActive ? 'bg-[#F2EFE9] border border-[#84492C]' : 'bg-[#F2EFE9] border border-transparent hover:border-[#3A3835]/15'
                      }`}>
                        
                        {isActive && (
                          <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-10 w-full flex justify-center">
                            <span className="flex items-center gap-1 text-[7px] font-bold text-[#84492C] uppercase tracking-[0.15em] bg-white px-2 py-0.5 rounded-[2px] shadow-[0_1px_3px_rgba(0,0,0,0.05)] border border-[#3A3835]/5">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              VIEWING
                            </span>
                          </div>
                        )}

                        {item.image_url ? (
                          <img 
                            src={item.image_url} 
                            className={`w-full h-full object-cover mix-blend-multiply transition-all duration-300 ${isActive ? 'opacity-100 scale-105' : 'opacity-85 group-hover:opacity-100 group-hover:scale-105'}`} 
                            alt={item.name} 
                            title={item.name} 
                          />
                        ) : (
                          <span className="text-[8px] text-[#8C8A86] uppercase tracking-[0.2em]">No Img</span>
                        )}
                      </div>

                      <div className="flex flex-col items-center text-center px-1">
                        <h3 className={`text-[9px] uppercase font-bold tracking-[0.1em] truncate w-full transition-colors ${isActive ? 'text-[#84492C]' : 'text-[#5A544F] group-hover:text-[#84492C]'}`}>
                          {item.name}
                        </h3>
                        {((item.stock || []).reduce((sum: number, stockItem: any) => sum + Number(stockItem?.qty || 0), 0) > 0) ? (
                          <p className={`text-[9px] mt-1 font-medium ${isActive ? 'text-[#3A3835]' : 'text-[#8C8A86]'}`}>
                            {item.price > 0 ? `THB ${item.price.toLocaleString()}` : 'POA'}
                          </p>
                        ) : (
                          <div className="mt-1 flex flex-col items-center">
                            <p className="text-[#DC2626] text-[9.5px] tracking-wider font-bold">
                              OUT OF STOCK
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* ⚡ 4. ปุ่ม ADD TO CART (ซ่อนไว้ชั่วคราวตามคำขอ: ซ่อนปุ่มตะกร้า) */}
          {/* 
          <div className="pt-2 max-w-lg mt-auto">
            {outOfStock ? (
              <button
                type="button"
                data-inquiry-trigger="true"
                onClick={() => {
                  trackAnalyticsCta('open_contact_channels', {
                    product_id: activeProduct.id,
                    product_name: activeProduct.name || activeProduct.sku,
                    source: 'out_of_stock_inquiry_button',
                  })
                  setIsInquiryOpen((prev) => !prev)
                }}
                className="w-full py-4 text-[11px] font-bold tracking-[0.12em] transition-all duration-300 shadow-sm rounded-[2px] flex justify-center items-center gap-2 bg-[#84492C] text-white hover:bg-[#6D3B23] active:scale-[0.99] cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                ติดต่อสอบถาม
              </button>
            ) : (
              <button
                onClick={handleAddToCart}
                disabled={isAddingToCart}
                className={`w-full py-4 text-[10px] uppercase font-bold tracking-[0.2em] transition-all duration-300 shadow-sm rounded-[2px] flex justify-center items-center gap-2 ${
                  addedSuccess 
                    ? 'bg-[#84492C] text-white' 
                    : 'bg-[#3A3835] text-white hover:bg-[#84492C] active:scale-[0.99]'
                }`}
              >
                {isAddingToCart ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                    ADDING...
                  </>
                ) : addedSuccess ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    ADDED TO CART
                  </>
                ) : (
                  'ADD TO CART'
                )}
              </button>
            )}
          </div>
          */}
          
        </div>
      </div>

      {/* ⚡ RECOMMENDED PRODUCTS SECTION */}
      {recommendedCollections && recommendedCollections.length > 0 && (
        <div className="w-full border-t border-[#D5D2CA]/70 mt-12 pt-16 pb-24">
          <div className="max-w-[1600px] mx-auto">
            <h2 className="text-xl md:text-2xl font-serif uppercase tracking-widest text-[#3A3835] font-normal mb-8 text-center">
              RECOMMENDED FOR YOU
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 w-full relative border-t border-[#D5D2CA]/70">
              {recommendedCollections.map((group) => {
                const slides = group.products
                  ?.filter((p: any) => p.image_url !== null && p.image_url !== "")
                  .map((p: any) => ({
                    image_url: p.image_url, price: p.price, sku: p.sku, name: p.name, 
                    width_cm: p.width_cm ?? p.specs?.width_cm ?? null,
                    length_cm: p.length_cm ?? p.specs?.length_cm ?? null,
                    thickness_cm: p.thickness_cm ?? p.specs?.thickness_cm ?? null,
                    discount_value: p.discount_value, discount_type: p.discount_type,
                    is_branch_special: p.is_branch_special, special_branch_name: p.special_branch_name,
                  })) || []
                if (slides.length === 0 && group.cover_image_url) {
                  slides.push({
                    image_url: group.cover_image_url, price: null, sku: "", name: "",
                    width_cm: group.products?.[0]?.width_cm ?? group.products?.[0]?.specs?.width_cm ?? null,
                    length_cm: group.products?.[0]?.length_cm ?? group.products?.[0]?.specs?.length_cm ?? null,
                    thickness_cm: group.products?.[0]?.thickness_cm ?? group.products?.[0]?.specs?.thickness_cm ?? null,
                    discount_value: null, discount_type: null,
                    is_branch_special: false, special_branch_name: null,
                  })
                }
                return (
                  <div key={group.id} className="border-b border-[#D5D2CA]/70 [&:not(:nth-child(2n))]:border-r lg:[&:not(:nth-child(4n))]:border-r flex flex-col justify-between items-center relative overflow-hidden">
                    <CollectionCard group={group} slides={slides} bgColor="#EAE7E0" />
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <MessengerInquiryButton
        productName={activeProduct.name || activeProduct.sku || 'สินค้านี้'}
        isOpen={isInquiryOpen}
        onOpenChange={setIsInquiryOpen}
      />
    </div>
  )
}
